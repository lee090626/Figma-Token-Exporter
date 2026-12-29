import { describe, expect, it } from "vitest";
import {
  readVersionedTokens, normalizeFigmaVariables, renderCssVariables, renderDtcgJson, renderScssVariables, renderTailwindTheme, renderTheme, renderTokensJson, withoutCollections,
  type FigmaStyle
} from "./index.js";

const alias = (id: string) => ({ type: "VARIABLE_ALIAS", id });
const rgb = (value: number) => ({ r: value, g: value, b: value, a: 1 });
const variableCollections = {
  base: { id: "base", name: "Primitives", defaultModeId: "b", modes: [{ modeId: "b", name: "Mode 1" }] },
  theme: { id: "theme", name: "Theme", defaultModeId: "l", modes: [{ modeId: "l", name: "Light" }, { modeId: "d", name: "Dark" }] }
};
const variables = {
  white: { id: "white", name: "color/white", variableCollectionId: "base", resolvedType: "COLOR", valuesByMode: { b: rgb(1) } },
  black: { id: "black", name: "color/black", variableCollectionId: "base", resolvedType: "COLOR", valuesByMode: { b: rgb(0) } },
  bg: { id: "bg", name: "color/bg", variableCollectionId: "theme", resolvedType: "COLOR", valuesByMode: { l: alias("white"), d: alias("black") } }
};
// Shapes and noise as the Plugin API returns them.
const text = (name: string, extra: Partial<FigmaStyle> = {}): FigmaStyle => ({
  type: "TEXT", name, description: "", fontName: { family: "Inter", style: "Bold", variationSettings: { wght: 700, slnt: 0 } }, fontSize: 32,
  lineHeight: { unit: "PERCENT", value: 120.00000476837158 }, letterSpacing: { unit: "PERCENT", value: -2 }, textCase: "ORIGINAL", boundVariables: {}, ...extra
});
const shadow = (extra = {}) => ({ type: "DROP_SHADOW", visible: true, radius: 12, spread: -2, offset: { x: 0, y: 4 }, color: { r: 0, g: 0, b: 0, a: 0.10000000149011612 }, boundVariables: {}, ...extra });
const paint = (name: string, extra = {}): FigmaStyle => ({ type: "PAINT", name, paints: [{ type: "SOLID", visible: true, opacity: 1, color: { r: 0, g: 0, b: 1 }, boundVariables: {}, ...extra }] });

function read(styles: FigmaStyle[]) {
  const skipped: string[] = [];
  const tokens = normalizeFigmaVariables({ variableCollections, variables, styles }, { onUnsupported: (name, reason) => skipped.push(`${reason} ${name}`) });
  expect(readVersionedTokens(JSON.parse(renderTokensJson(tokens)))).toEqual(tokens);
  const styleTokens = tokens.filter(({ collection }) => collection?.endsWith("styles"));
  return { tokens, styleTokens, skipped, css: renderCssVariables(tokens) };
}

describe("text styles", () => {
  it("renders one token in every format", () => {
    const { tokens, css } = read([text("Heading/Large", { textCase: "UPPER" })]);
    expect(css).toContain("--typography-heading-large: 700 32px/1.2 Inter;\n  --typography-heading-large-letter-spacing: -0.02em;\n  --typography-heading-large-text-transform: uppercase;");
    expect(renderTailwindTheme(tokens)).toContain("@utility typography-heading-large {\n  font: var(--typography-heading-large);\n  letter-spacing: var(--typography-heading-large-letter-spacing);\n  text-transform: var(--typography-heading-large-text-transform);\n}");
    expect(renderScssVariables(tokens)).toContain('$typography-heading-large: ("font-family": (Inter), "font-size": 32px, "font-weight": 700, "line-height": 1.2, "letter-spacing": -0.02em, "text-transform": uppercase);');
    expect(renderTheme(tokens)).toContain('"fontSize": "32px"');
    expect(JSON.parse(renderDtcgJson(tokens)).typography.Heading.Large).toEqual({
      $type: "typography",
      $value: { fontFamily: "Inter", fontSize: { value: 32, unit: "px" }, fontWeight: 700, letterSpacing: { value: -0.64, unit: "px" }, lineHeight: 1.2 }
    });
  });

  it("finds the weight anywhere in the style name", () => {
    const names = ["Bold Condensed", "Black Extended", "SemiBoldItalic", "BoldItalic", "Condensed Extra Light", "Italic", "Display"];
    const values = names.map((style) => read([text("Body", { fontName: { family: "Any", style } })]).styleTokens[0].value as { fontWeight: number; fontStyle?: string });
    expect(values.map(({ fontWeight, fontStyle }) => [fontWeight, fontStyle])).toEqual([[700, undefined], [900, undefined], [600, "italic"], [700, "italic"], [200, undefined], [400, "italic"], [400, undefined]]);
  });

  it("keeps the extra variables of a style apart from other styles", () => {
    const { tokens } = read([text("Body"), text("Body letter spacing"), ...["Card", "Card value"].map((name): FigmaStyle => ({ type: "EFFECT", name, effects: [shadow({ boundVariables: { color: alias("bg") } })] }))]);
    const names = renderTailwindTheme(tokens).split("[data-theme")[0].match(/--[\w-]+(?=:)/g) ?? [];
    expect(new Set(names).size).toBe(names.length);
    expect(tokens.filter(({ type }) => type === "shadow" || type === "typography")).toHaveLength(4);
  });

  it("uses a plain class for names Tailwind rejects as utilities", () => {
    const css = renderTailwindTheme(read([text("제목/큰 글씨")]).tokens);
    expect(css).toContain("@layer utilities {\n  .typography-제목-큰-글씨 {\n    font: var(--typography-제목-큰-글씨);");
    expect(css).not.toContain("@utility");
  });

  it("reads italics, px and automatic line heights, and unusual weight names", () => {
    const { styleTokens } = read([
      text("Quote", { fontName: { family: "Noto Sans KR", style: "Semi Bold Italic" }, lineHeight: { unit: "PIXELS", value: 24 }, letterSpacing: { unit: "PIXELS", value: 0.5 } }),
      text("Label", { fontName: { family: "Roboto", style: "Condensed Medium" }, lineHeight: { unit: "AUTO" }, letterSpacing: { unit: "PERCENT", value: 0 } })
    ]);
    expect(styleTokens.map(({ value }) => value)).toEqual([
      { fontFamily: "Roboto", fontSize: 32, fontWeight: 500, lineHeight: "normal", letterSpacing: "0" },
      { fontFamily: "Noto Sans KR", fontSize: 32, fontWeight: 600, lineHeight: "24px", letterSpacing: "0.5px", fontStyle: "italic" }
    ]);
  });
});

describe("effect styles", () => {
  it("joins drop and inner shadows and skips blurs", () => {
    const { css, skipped } = read([
      { type: "EFFECT", name: "Shadow/Card", effects: [shadow(), shadow({ type: "INNER_SHADOW", radius: 0, spread: 0, offset: { x: 0, y: 1 } }), shadow({ visible: false })] },
      { type: "EFFECT", name: "Glass", effects: [{ type: "BACKGROUND_BLUR", radius: 8, visible: true }] }
    ]);
    expect(css).toContain("--shadow-card: 0px 4px 12px -2px #0000001a, inset 0px 1px 0px 0px #0000001a;");
    expect(skipped).toEqual(["unsupported-style Glass"]);
  });

  it("switches with the theme of a bound color", () => {
    const { css, tokens } = read([{ type: "EFFECT", name: "Card", effects: [shadow({ boundVariables: { color: alias("bg") } })] }]);
    expect(css.split("[data-theme").map((block) => /--shadow-card: .*/.exec(block)?.[0])).toEqual([
      "--shadow-card: 0px 4px 12px -2px #ffffff;", "--shadow-card: 0px 4px 12px -2px #ffffff;", "--shadow-card: 0px 4px 12px -2px #000000;"
    ]);
    const tailwind = renderTailwindTheme(tokens);
    expect(tailwind).toContain("@theme {\n  --shadow-card: var(--shadow-card-value);\n}");
    expect(tailwind.split("[data-theme")[2]).toContain("--shadow-card-value: 0px 4px 12px -2px #000000;");
  });
});

describe("color styles", () => {
  it("applies opacity and refers to a bound variable", () => {
    const { css } = read([paint("Brand/Primary", { opacity: 0.800000011920929 }), paint("Surface", { boundVariables: { color: alias("bg") } })]);
    expect(css).toContain("--color-brand-primary: #0000ffcc;");
    expect(css).toContain("--color-surface: var(--color-bg);");
  });

  it("skips gradients and mixed paints", () => {
    const solid = { type: "SOLID", color: { r: 0, g: 0, b: 0 } };
    expect(read([{ type: "PAINT", name: "Sunset", paints: [{ type: "GRADIENT_LINEAR" }] }, { type: "PAINT", name: "Two", paints: [solid, solid] }]).skipped)
      .toEqual(["unsupported-style Sunset", "unsupported-style Two"]);
  });

  it("keeps variables' names and never lets a style break an export", () => {
    const { tokens, styleTokens, skipped } = read([paint("White"), paint("Color/BG/Hover"), paint("Blue"), paint("Blue/100"), paint("a b"), paint("a-b"), paint("A.B"), paint("a_b"), paint("a+b"), text("Body"), text("Body/Small")]);
    expect(styleTokens.map(({ path }) => path.join("/")).sort()).toEqual(expect.arrayContaining(["color/Blue/100", "color/Blue/default", "color/style/White", "color/style/BG/Hover", "typography/Body/Small", "typography/Body/default"]));
    // "a b", "a-b", "A.B", "a_b", and "a+b" are one CSS name, and a style has two names to try.
    expect(skipped).toHaveLength(3);
    expect(skipped.every((item) => item.startsWith("duplicate-style "))).toBe(true);
    for (const render of [renderCssVariables, renderTailwindTheme, renderScssVariables, renderTheme, renderDtcgJson]) expect(() => render(tokens)).not.toThrow();
  });
});

describe("styles that depend on two collections", () => {
  const collections = {
    ...variableCollections,
    device: { id: "device", name: "Device", defaultModeId: "k", modes: [{ modeId: "k", name: "Desktop" }, { modeId: "m", name: "Mobile" }] }
  };
  const all = {
    ...variables,
    blur: { id: "blur", name: "size/blur", variableCollectionId: "device", resolvedType: "FLOAT", valuesByMode: { k: 20, m: 6 } }
  };
  const readBoth = (styles: FigmaStyle[]) => normalizeFigmaVariables({ variableCollections: collections, variables: all, styles });
  const both: FigmaStyle = { type: "EFFECT", name: "Card", effects: [shadow({ boundVariables: { color: alias("bg"), radius: alias("blur") } })] };
  const card = (css: string, selector: string) => css.split(`\n${selector} {\n`)[1]?.split("}")[0].match(/--shadow-card: ([^;]+);/)?.[1];

  it("adds a value for each pair of modes", () => {
    const tokens = readBoth([both]);
    expect(readVersionedTokens(JSON.parse(renderTokensJson(tokens)))).toEqual(tokens);
    const css = `\n${renderCssVariables(tokens)}`;
    const [dark, light, desktop, mobile] = ["dark", "light", "desktop", "mobile"].map((mode) => `[data-theme~="${mode}"]`);
    expect(card(css, ":root")).toBe("0px 4px 20px -2px #ffffff");
    expect(card(css, dark)).toBe("0px 4px 20px -2px #000000");
    expect(card(css, mobile)).toBe("0px 4px 6px -2px #ffffff");
    expect(card(css, desktop)).toBe("0px 4px 20px -2px #ffffff");
    expect(card(css, dark + mobile)).toBe("0px 4px 6px -2px #000000");
    expect(card(css, dark + desktop)).toBe("0px 4px 20px -2px #000000");
    expect(card(css, light)).toBe("0px 4px 20px -2px #ffffff");
    expect(renderTheme(tokens)).toContain('"dark mobile": {');
    expect(renderScssVariables(tokens)).toContain('"dark mobile": (');
    expect(JSON.parse(renderDtcgJson(tokens)).shadow.Card.$extensions["figma-token"].combinations).toHaveLength(4);
  });

  it("keeps collections that share one mode name apart", () => {
    const names = (id: string, first: string, second: string) => ({ id, name: id, defaultModeId: "a", modes: [{ modeId: "a", name: first }, { modeId: "b", name: second }] });
    const read = (one: string[], two: string[]) => `\n${renderCssVariables(normalizeFigmaVariables({
      variableCollections: { c: names("c", one[0], one[1]), s: names("s", two[0], two[1]) },
      variables: {
        bg: { name: "color/bg", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { a: rgb(1), b: rgb(0) } },
        blur: { name: "size/blur", variableCollectionId: "s", resolvedType: "FLOAT", valuesByMode: { a: 20, b: 6 } }
      },
      styles: [both]
    }), { modeSelector: ".{mode}" })}`;
    const css = read(["Default", "Dark"], ["Default", "Compact"]);
    expect(card(css, ".compact.dark")).toBe("0px 4px 6px -2px #000000");
    expect(card(css, ".default")).toBe("0px 4px 20px -2px #ffffff");
    expect(css).not.toContain(".default.");
    // The same modes switch together, so no combination is needed.
    expect(read(["Light", "Dark"], ["Light", "Dark"])).not.toMatch(/\.dark\.|\.light\./);
  });

  it("finds values that change only when both modes are on", () => {
    const variables = {
      base: { name: "color/base", variableCollectionId: "device", resolvedType: "COLOR", valuesByMode: { k: rgb(1), m: rgb(0) } },
      bg: { name: "color/bg", variableCollectionId: "theme", resolvedType: "COLOR", valuesByMode: { l: rgb(1), d: alias("base") } }
    };
    const css = `\n${renderCssVariables(normalizeFigmaVariables({ variableCollections: collections, variables, styles: [{ type: "EFFECT", name: "Card", effects: [shadow({ boundVariables: { color: alias("bg") } })] }] }), { modeSelector: ".{mode}" })}`;
    expect(card(css, ".dark.mobile")).toBe("0px 4px 12px -2px #000000");
    expect(card(css, ".light.mobile")).toBe("0px 4px 12px -2px #ffffff");
  });

  it("joins selectors of any shape", () => {
    const tokens = readBoth([both]);
    expect(renderCssVariables(tokens, { modeSelector: ".{mode}" })).toContain("\n.dark.mobile {\n");
    expect(renderCssVariables(tokens, { modeSelector: "html.{mode}" })).toContain("\n:is(html.dark):is(html.mobile) {\n");
    expect(renderCssVariables(tokens, { modeSelector: "@media (prefers-color-scheme: {mode})" }))
      .toContain('@media (prefers-color-scheme: dark) {\n  [data-theme~="mobile"] {\n    --shadow-card: 0px 4px 6px -2px #000000;\n  }\n}\n');
  });

  it("writes no block for a mode that leaves the value as it is", () => {
    const same = { ...all, blur: { ...all.blur, valuesByMode: { k: 20, m: 20 } } };
    const [token] = normalizeFigmaVariables({ variableCollections: collections, variables: same, styles: [both] }).filter(({ type }) => type === "shadow");
    expect(token.modes?.map(({ name }) => name)).toEqual(["Dark"]);
    expect(token.combinations).toBeUndefined();
  });

  it("adds nothing when one collection decides the value", () => {
    const one = readBoth([{ type: "EFFECT", name: "Card", effects: [shadow({ boundVariables: { color: alias("bg") } })] }]);
    expect(one.some(({ combinations }) => combinations)).toBe(false);
  });
});

describe("output options", () => {
  const { tokens } = read([text("Body", { lineHeight: { unit: "PIXELS", value: 40 }, letterSpacing: { unit: "PIXELS", value: 0.8 } }), { type: "EFFECT", name: "Card", effects: [shadow()] }, paint("Link", { boundVariables: { color: alias("bg") } })]);
  const sized = [...tokens, { name: "a", path: ["spacing", "a"], type: "spacing" as const, value: 13 }, { name: "b", path: ["borderWidth", "b"], type: "borderWidth" as const, value: 1 }];

  it("writes rem except for borders and shadows", () => {
    const css = renderCssVariables(sized, { unit: "rem" });
    expect(css).toContain("--typography-body: 700 2rem/2.5rem Inter;\n  --typography-body-letter-spacing: 0.05rem;");
    expect(css).toContain("--spacing-a: 0.8125rem;");
    expect(css).toContain("--border-width-b: 1px;");
    expect(css).toContain("--shadow-card: 0px 4px 12px -2px");
    expect(renderScssVariables(sized, { unit: "rem" })).toContain('"font-size": 2rem');
    expect(renderTheme(sized, "theme", { unit: "rem" })).toContain('"fontSize": "2rem"');
    expect(JSON.parse(renderDtcgJson(sized, { unit: "rem" })).spacing.a.$value).toEqual({ value: 0.8125, unit: "rem" });
  });

  it("keeps values and modes that came from an excluded collection", () => {
    const withoutPrimitives = renderCssVariables(withoutCollections(tokens, ["Primitives"]));
    expect(withoutPrimitives).not.toContain("--color-white");
    expect(withoutPrimitives).toContain("--color-bg: #ffffff;");
    expect(withoutPrimitives).toContain("--color-link: var(--color-bg);");
    const css = renderCssVariables(withoutCollections(tokens, ["Theme"]));
    expect(css).toContain("--color-link: var(--color-white);");
    expect(css.split('[data-theme~="dark"]')[1]).toContain("--color-link: var(--color-black);");
    expect(withoutCollections(tokens, ["Other"])).toBe(tokens);
  });

  it("writes the stable DTCG format on request", () => {
    const veil = { name: "$veil 1.5", path: ["color", "$veil", "1.5"], type: "color" as const, value: { r: 255, g: 51, b: 0, a: 0.4 }, description: "Behind dialogs" };
    const dtcg = JSON.parse(renderDtcgJson([...sized, veil, { ...veil, name: "x", path: ["color", "x"], alias: "color/$veil/1.5", description: undefined }], { dtcg: "2025.10" }));
    expect(dtcg.color.veil["1_5"]).toEqual({ $type: "color", $value: { colorSpace: "srgb", components: [1, 0.2, 0], alpha: 0.4, hex: "#ff3300" }, $description: "Behind dialogs" });
    expect(dtcg.color.x.$value).toBe("{color.veil.1_5}");
    expect(dtcg.shadow.Card.$value.color).toEqual({ colorSpace: "srgb", components: [0, 0, 0], alpha: 0.1, hex: "#000000" });
  });
});
