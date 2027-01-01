import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  diffTokens,
  isDesignTokenArray,
  readVersionedTokens,
  normalizeFigmaVariables,
  renderCssVariables,
  renderDtcgJson,
  renderScssVariables,
  renderTailwindTheme,
  renderTheme,
  renderTokensJson,
  unknownTokenType,
  upgradeLegacyTokens,
  generateVariableName,
  type DesignToken
} from "./index.js";

const tokens: DesignToken[] = [
  { name: "color/brand/primary", path: ["color", "brand", "primary"], type: "color", value: { r: 51, g: 102, b: 255, a: 1 } },
  { name: "brand/secondary", path: ["brand", "secondary"], type: "color", value: { r: 255, g: 0, b: 0, a: 0.5 } },
  { name: "color/brand/overlay/subtle", path: ["color", "brand", "overlay", "subtle"], type: "color", value: { r: 0, g: 0, b: 0, a: 0.5 } },
  { name: "spacing/small", path: ["spacing", "small"], type: "spacing", value: 8 },
  { name: "spacing/layout/card/gap", path: ["spacing", "layout", "card", "gap"], type: "spacing", value: 24 },
  { name: "radius/medium", path: ["radius", "medium"], type: "radius", value: 8 },
  { name: "borderWidth/thin", path: ["borderWidth", "thin"], type: "borderWidth", value: 1 },
  { name: "size/icon", path: ["size", "icon"], type: "size", value: 20 },
  { name: "fontSize/body", path: ["fontSize", "body"], type: "fontSize", value: 16 },
  { name: "opacity/disabled", path: ["opacity", "disabled"], type: "opacity", value: 0.5 }
];

const numericTokens: DesignToken[] = [
  { name: "spacing/small", path: ["spacing", "small"], type: "spacing", value: 8 },
  { name: "radius/medium", path: ["radius", "medium"], type: "radius", value: 8 },
  { name: "borderWidth/thin", path: ["borderWidth", "thin"], type: "borderWidth", value: 1 },
  { name: "size/icon", path: ["size", "icon"], type: "size", value: 20 },
  { name: "fontSize/body", path: ["fontSize", "body"], type: "fontSize", value: 16 },
  { name: "opacity/disabled", path: ["opacity", "disabled"], type: "opacity", value: 0.5 }
];

const shapeFallbackFixture = {
  variableCollections: { shape: { name: "Shape", defaultModeId: "light", modes: [{ modeId: "light", name: "Light" }] } },
  variables: {
    extraLarge: { name: "ExtraLarge - 28", variableCollectionId: "shape", resolvedType: "FLOAT", valuesByMode: { light: 28 } }
  }
};

const outputTokens = [...numericTokens, ...normalizeFigmaVariables(shapeFallbackFixture)];

const numericOutputFiles = {
  "tokens.json": renderTokensJson(outputTokens),
  "theme.ts": renderTheme(outputTokens),
  "variables.css": renderCssVariables(outputTokens),
  "tokens.scss": renderScssVariables(outputTokens),
  "tailwind.css": renderTailwindTheme(outputTokens),
  "tokens.dtcg.json": renderDtcgJson(outputTokens)
};

const figmaInput = { meta: {
  variableCollections: { c: { name: "Brand", defaultModeId: "light", modes: [{ modeId: "light", name: "Light" }, { modeId: "dark", name: "Dark" }] } },
  variables: {
    base: { name: "color/brand/primary", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { light: { r: 0.2, g: 0.4, b: 1, a: 1 }, dark: { r: 0, g: 0, b: 0, a: 1 } } },
    unprefixedColor: { name: "brand/secondary", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { light: { r: 1, g: 0, b: 0, a: 0.5 } } },
    alias: { name: "color/brand/alias", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "base" } } },
    spacing: { name: "spacing/layout/card/gap", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: 24 } },
    radius: { name: "radius/medium", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: 12 } },
    fontSize: { name: "fontSize/body", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: 16 } },
    opacity: { name: "opacity/disabled", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: 0.5 } },
    unclassifiedFloat: { name: "ExtraLarge - 28", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: 28 } },
    shadow: { name: "shadow/card", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: 1 } },
    deleted: { name: "spacing/deleted", deletedButReferenced: true, resolvedType: "FLOAT", valuesByMode: { light: 1 } }
  }
} };

describe("core", () => {
  it("normalizes supported Figma variables, resolves aliases, uses one mode, and skips unsupported types", () => {
    const skipped: string[] = [];
    expect(normalizeFigmaVariables(figmaInput, { onUnsupported: (name, reason, collection) => skipped.push(`${reason}:${name}:${collection ?? ""}`) })).toMatchInlineSnapshot(`
      [
        {
          "collection": "Brand",
          "mode": "Light",
          "name": "brand/secondary",
          "path": [
            "brand",
            "secondary",
          ],
          "type": "color",
          "value": {
            "a": 0.5,
            "b": 0,
            "g": 0,
            "r": 255,
          },
        },
        {
          "alias": "color/brand/primary",
          "collection": "Brand",
          "mode": "Light",
          "name": "color/brand/alias",
          "path": [
            "color",
            "brand",
            "alias",
          ],
          "type": "color",
          "value": {
            "a": 1,
            "b": 255,
            "g": 102,
            "r": 51,
          },
        },
        {
          "collection": "Brand",
          "mode": "Light",
          "modes": [
            {
              "name": "Dark",
              "value": {
                "a": 1,
                "b": 0,
                "g": 0,
                "r": 0,
              },
            },
          ],
          "name": "color/brand/primary",
          "path": [
            "color",
            "brand",
            "primary",
          ],
          "type": "color",
          "value": {
            "a": 1,
            "b": 255,
            "g": 102,
            "r": 51,
          },
        },
        {
          "collection": "Brand",
          "mode": "Light",
          "name": "fontSize/body",
          "path": [
            "fontSize",
            "body",
          ],
          "type": "fontSize",
          "value": 16,
        },
        {
          "collection": "Brand",
          "mode": "Light",
          "name": "opacity/disabled",
          "path": [
            "opacity",
            "disabled",
          ],
          "type": "opacity",
          "value": 0.5,
        },
        {
          "collection": "Brand",
          "mode": "Light",
          "name": "radius/medium",
          "path": [
            "radius",
            "medium",
          ],
          "type": "radius",
          "value": 12,
        },
        {
          "collection": "Brand",
          "mode": "Light",
          "name": "spacing/layout/card/gap",
          "path": [
            "spacing",
            "layout",
            "card",
            "gap",
          ],
          "type": "spacing",
          "value": 24,
        },
      ]
    `);
    expect(skipped).toEqual(["unclassified-float:ExtraLarge - 28:Brand", "unclassified-float:shadow/card:Brand"]);
  });

  it("falls back to collection names for unprefixed FLOAT variables", () => {
    const skipped: string[] = [];
    const result = normalizeFigmaVariables({
      variableCollections: {
        shape: { name: "Shape", modes: [{ modeId: "light", name: "Light" }] },
        spacing: { name: "Spacing", modes: [{ modeId: "light", name: "Light" }] },
        radius: { name: "Radius", modes: [{ modeId: "light", name: "Light" }] },
        unknown: { name: "Unknown", modes: [{ modeId: "light", name: "Light" }] }
      },
      variables: {
        xl: { name: "ExtraLarge - 28", variableCollectionId: "shape", resolvedType: "FLOAT", valuesByMode: { light: 28 } },
        sm: { name: "Small - 10", variableCollectionId: "spacing", resolvedType: "FLOAT", valuesByMode: { light: 10 } },
        md: { name: "Medium - 12", variableCollectionId: "radius", resolvedType: "FLOAT", valuesByMode: { light: 12 } },
        random: { name: "RandomName - 5", variableCollectionId: "unknown", resolvedType: "FLOAT", valuesByMode: { light: 5 } }
      }
    }, { onUnsupported: (name, reason, collection) => skipped.push(`${reason}:${name}:${collection}`) });

    expect(result.map((token) => `${token.path.join("/")}:${token.type}:${token.value}`)).toEqual([
      "radius/Medium - 12:radius:12",
      "radius/ExtraLarge - 28:radius:28",
      "spacing/Small - 10:spacing:10"
    ]);
    expect(renderTheme(result)).toMatchInlineSnapshot(`
      "export const theme = {
        "radius": {
          "medium12": "12px",
          "extraLarge28": "28px"
        },
        "spacing": {
          "small10": "10px"
        }
      } as const;
      "
    `);
    expect(renderDtcgJson(result)).toMatchInlineSnapshot(`
      "{
        "radius": {
          "Medium - 12": {
            "$type": "dimension",
            "$value": {
              "value": 12,
              "unit": "px"
            }
          },
          "ExtraLarge - 28": {
            "$type": "dimension",
            "$value": {
              "value": 28,
              "unit": "px"
            }
          }
        },
        "spacing": {
          "Small - 10": {
            "$type": "dimension",
            "$value": {
              "value": 10,
              "unit": "px"
            }
          }
        }
      }
      "
    `);
    expect(skipped).toEqual(["unclassified-float:RandomName - 5:Unknown"]);
  });

  it("classifies collection fallback by words instead of matching substrings", () => {
    const skipped: string[] = [];
    const result = normalizeFigmaVariables({
      variableCollections: {
        shape: { name: "sHaPe / Corners", modes: [{ modeId: "light", name: "Light" }] },
        font: { name: "Font Size", modes: [{ modeId: "light", name: "Light" }] },
        context: { name: "Context", modes: [{ modeId: "light", name: "Light" }] },
        shapeshifter: { name: "Shapeshifter", modes: [{ modeId: "light", name: "Light" }] }
      },
      variables: {
        corner: { name: "2XL", variableCollectionId: "shape", resolvedType: "FLOAT", valuesByMode: { light: 28 } },
        body: { name: "Body 16px", variableCollectionId: "font", resolvedType: "FLOAT", valuesByMode: { light: 16 } },
        context: { name: "100%", variableCollectionId: "context", resolvedType: "FLOAT", valuesByMode: { light: 100 } },
        shapeshifter: { name: "-4", variableCollectionId: "shapeshifter", resolvedType: "FLOAT", valuesByMode: { light: -4 } }
      }
    }, { onUnsupported: (name) => skipped.push(name) });

    expect(result.map((token) => `${token.type}:${token.name}`)).toEqual(["fontSize:Body 16px", "radius:2XL"]);
    expect(skipped).toEqual(["100%", "-4"]);
  });

  it("classifies border widths and sizes from names and collections", () => {
    const result = normalizeFigmaVariables({
      variableCollections: {
        border: { name: "Border Width", modes: [{ modeId: "light", name: "Light" }] },
        size: { name: "Size", modes: [{ modeId: "light", name: "Light" }] }
      },
      variables: {
        namedBorder: { name: "border-width/thin", variableCollectionId: "border", resolvedType: "FLOAT", valuesByMode: { light: 1 } },
        namedSize: { name: "size/icon", variableCollectionId: "size", resolvedType: "FLOAT", valuesByMode: { light: 20 } },
        fallbackBorder: { name: "Hairline", variableCollectionId: "border", resolvedType: "FLOAT", valuesByMode: { light: 0.5 } },
        fallbackSize: { name: "Avatar", variableCollectionId: "size", resolvedType: "FLOAT", valuesByMode: { light: 32 } }
      }
    });

    expect(result.map((token) => `${token.type}:${token.path.join("/")}:${token.value}`)).toEqual([
      "borderWidth:border-width/thin:1",
      "borderWidth:borderWidth/Hairline:0.5",
      "size:size/Avatar:32",
      "size:size/icon:20"
    ]);
  });

  it("keeps border width and size edge cases safe in every export format", () => {
    const skipped: string[] = [];
    const result = normalizeFigmaVariables({
      variableCollections: {
        border: { name: "Border Width", modes: [{ modeId: "light", name: "Light" }] },
        size: { name: "Size", modes: [{ modeId: "light", name: "Light" }] },
        borderColors: { name: "Border Colors", modes: [{ modeId: "light", name: "Light" }] }
      },
      variables: {
        negative: { name: "borderWidth/-4", variableCollectionId: "border", resolvedType: "FLOAT", valuesByMode: { light: -4 } },
        positive: { name: "borderWidth/4", variableCollectionId: "border", resolvedType: "FLOAT", valuesByMode: { light: 4 } },
        fraction: { name: "borderWidth/0.5", variableCollectionId: "border", resolvedType: "FLOAT", valuesByMode: { light: 0.5 } },
        leadingZero: { name: "borderWidth/05", variableCollectionId: "border", resolvedType: "FLOAT", valuesByMode: { light: 5 } },
        percent: { name: "size/100%", variableCollectionId: "size", resolvedType: "FLOAT", valuesByMode: { light: 100 } },
        plain: { name: "size/100", variableCollectionId: "size", resolvedType: "FLOAT", valuesByMode: { light: 100 } },
        fallbackBorder: { name: "Hairline", variableCollectionId: "border", resolvedType: "FLOAT", valuesByMode: { light: 1 } },
        fallbackSize: { name: "Avatar", variableCollectionId: "size", resolvedType: "FLOAT", valuesByMode: { light: 32 } },
        nan: { name: "borderWidth/invalid", variableCollectionId: "border", resolvedType: "FLOAT", valuesByMode: { light: Number.NaN } },
        infinity: { name: "size/invalid", variableCollectionId: "size", resolvedType: "FLOAT", valuesByMode: { light: Infinity } },
        undefinedBorder: { name: "borderWidth/missing", variableCollectionId: "border", resolvedType: "FLOAT", valuesByMode: { light: undefined } },
        missingSize: { name: "size/missing", variableCollectionId: "size", resolvedType: "FLOAT", valuesByMode: {} },
        borderColor: { name: "Divider", variableCollectionId: "borderColors", resolvedType: "FLOAT", valuesByMode: { light: 1 } }
      }
    }, { onUnsupported: (name) => skipped.push(name) });
    const files = {
      json: renderTokensJson(result),
      theme: renderTheme(result),
      css: renderCssVariables(result),
      scss: renderScssVariables(result),
      tailwind: renderTailwindTheme(result),
      dtcg: renderDtcgJson(result)
    };

    expect(result.map((token) => `${token.type}:${token.path.join("/")}:${token.value}`)).toEqual([
      "borderWidth:borderWidth/-4:-4",
      "borderWidth:borderWidth/0.5:0.5",
      "borderWidth:borderWidth/05:5",
      "borderWidth:borderWidth/4:4",
      "borderWidth:borderWidth/Hairline:1",
      "size:size/100:100",
      "size:size/100%:100",
      "size:size/Avatar:32"
    ]);
    expect(skipped).toEqual(["Divider"]);
    expect(files.json).not.toMatch(/undefined|NaN|Infinity/);
    expect(files.theme).toContain('"negative4": "-4px"');
    expect(files.theme).toContain('"_4": "4px"');
    expect(files.theme).toContain('"_0Dot5": "0.5px"');
    expect(files.theme).toContain('"_05": "5px"');
    expect(files.theme).toContain('"_100Percent": "100px"');
    expect(files.theme).toContain('"_100": "100px"');
    for (const output of [files.css, files.scss, files.tailwind]) {
      expect(output).toContain("border-width-negative-4: -4px;");
      expect(output).toContain("border-width-4: 4px;");
      expect(output).toContain("border-width-0-dot-5: 0.5px;");
      expect(output).toContain("border-width-05: 5px;");
      expect(output).toContain("size-100-percent: 100px;");
      expect(output).toContain("size-100: 100px;");
      expect(output).not.toMatch(/undefinedpx|NaNpx|Infinitypx/);
    }
    const dtcg = JSON.parse(files.dtcg);
    expect(dtcg.borderWidth.Hairline).toEqual({ $type: "dimension", $value: { value: 1, unit: "px" } });
    expect(dtcg.size.Avatar).toEqual({ $type: "dimension", $value: { value: 32, unit: "px" } });
  });

  it("keeps existing type exports stable without border widths or sizes", () => {
    const skipped: string[] = [];
    const result = normalizeFigmaVariables({
      variableCollections: {
        spacing: { name: "Spacing", modes: [{ modeId: "light", name: "Light" }] },
        shape: { name: "Shape", modes: [{ modeId: "light", name: "Light" }] },
        text: { name: "Text Styles", modes: [{ modeId: "light", name: "Light" }] },
        opacity: { name: "Opacity", modes: [{ modeId: "light", name: "Light" }] },
        borderColors: { name: "Border Colors", modes: [{ modeId: "light", name: "Light" }] }
      },
      variables: {
        color: { name: "color/primary", resolvedType: "COLOR", valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 } } },
        spacing: { name: "Grid", variableCollectionId: "spacing", resolvedType: "FLOAT", valuesByMode: { light: 8 } },
        radius: { name: "Small", variableCollectionId: "shape", resolvedType: "FLOAT", valuesByMode: { light: 4 } },
        fontSize: { name: "Body", variableCollectionId: "text", resolvedType: "FLOAT", valuesByMode: { light: 16 } },
        opacity: { name: "Disabled", variableCollectionId: "opacity", resolvedType: "FLOAT", valuesByMode: { light: 0.5 } },
        borderColor: { name: "Divider", variableCollectionId: "borderColors", resolvedType: "FLOAT", valuesByMode: { light: 1 } }
      }
    }, { onUnsupported: (name) => skipped.push(name) });
    const files = {
      theme: renderTheme(result),
      css: renderCssVariables(result),
      dtcg: JSON.parse(renderDtcgJson(result))
    };

    expect(result.map((token) => `${token.type}:${token.value}`)).toEqual(["color:[object Object]", "opacity:0.5", "radius:4", "spacing:8", "fontSize:16"]);
    expect(skipped).toEqual(["Divider"]);
    expect(files.theme).toContain('"fontSize": {\n    "body": "16px"');
    expect(files.theme).not.toContain('"size"');
    expect(files.theme).not.toContain('"borderWidth"');
    expect(files.css).toContain("--color-primary: #ff0000;");
    expect(files.css).toContain("--spacing-grid: 8px;");
    expect(files.css).toContain("--radius-small: 4px;");
    expect(files.css).toContain("--font-size-body: 16px;");
    expect(files.css).toContain("--opacity-disabled: 0.5;");
    expect(files.dtcg.fontSize.Body).toEqual({ $type: "dimension", $value: { value: 16, unit: "px" } });
    expect(files.dtcg.opacity.Disabled).toEqual({ $type: "number", $value: 0.5 });
  });

  it("keeps finite numeric edge values and skips non-finite values", () => {
    const result = normalizeFigmaVariables({
      variableCollections: { c: { name: "Shape", modes: [{ modeId: "light", name: "Light" }] } },
      variables: {
        zero: { name: "radius/0", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: 0 } },
        negative: { name: "spacing/-4", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: -4 } },
        fraction: { name: "radius/0.5", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: 0.5 } },
        large: { name: "spacing/2XL", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: Number.MAX_SAFE_INTEGER } },
        nan: { name: "radius/invalid", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: Number.NaN } },
        infinity: { name: "color/invalid", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { light: { r: Infinity, g: 0, b: 0, a: 1 } } }
      }
    });

    expect(result.map((token) => `${token.name}:${token.value}`)).toEqual([
      "radius/0:0",
      "radius/0.5:0.5",
      "spacing/-4:-4",
      `spacing/2XL:${Number.MAX_SAFE_INTEGER}`
    ]);
    expect(isDesignTokenArray([{ ...tokens[0], value: { r: Infinity, g: 0, b: 0, a: 1 } }])).toBe(false);
    expect(isDesignTokenArray([{ ...tokens[3], value: Number.NaN }])).toBe(false);
    expect(isDesignTokenArray([{ ...tokens[0], value: 8 }])).toBe(false);
    expect(isDesignTokenArray([{ ...tokens[3], value: { r: 1, g: 0, b: 0, a: 1 } }])).toBe(false);
  });

  it("keeps signed and percent token names distinct in all export formats", () => {
    const numericNames: DesignToken[] = [
      { name: "radius/-4", path: ["radius", "-4"], type: "radius", value: -4 },
      { name: "radius/4", path: ["radius", "4"], type: "radius", value: 4 },
      { name: "radius/0.5", path: ["radius", "0.5"], type: "radius", value: 0.5 },
      { name: "radius/05", path: ["radius", "05"], type: "radius", value: 5 },
      { name: "opacity/100%", path: ["opacity", "100%"], type: "opacity", value: 1 },
      { name: "opacity/100", path: ["opacity", "100"], type: "opacity", value: 100 }
    ];
    const files = {
      "tokens.json": renderTokensJson(numericNames),
      "theme.ts": renderTheme(numericNames),
      "variables.css": renderCssVariables(numericNames),
      "tokens.scss": renderScssVariables(numericNames),
      "tailwind.css": renderTailwindTheme(numericNames),
      "tokens.dtcg.json": renderDtcgJson(numericNames)
    };

    expect(readVersionedTokens(JSON.parse(files["tokens.json"]))).toEqual(numericNames);
    expect(files["theme.ts"]).toContain('"negative4": "-4px"');
    expect(files["theme.ts"]).toContain('"_4": "4px"');
    expect(files["theme.ts"]).toContain('"_0Dot5": "0.5px"');
    expect(files["theme.ts"]).toContain('"_05": "5px"');
    expect(files["theme.ts"]).toContain('"_100Percent": 1');
    expect(files["theme.ts"]).toContain('"_100": 100');
    for (const output of [files["variables.css"], files["tokens.scss"], files["tailwind.css"]]) {
      expect(output).toContain("radius-negative-4: -4px;");
      expect(output).toContain("radius-4: 4px;");
      expect(output).toContain("radius-0-dot-5: 0.5px;");
      expect(output).toContain("radius-05: 5px;");
      expect(output).toContain("opacity-100-percent: 1;");
      expect(output).toContain("opacity-100: 100;");
    }
    const dtcg = JSON.parse(files["tokens.dtcg.json"]);
    expect(dtcg.radius["-4"].$value).toEqual({ value: -4, unit: "px" });
    expect(dtcg.opacity["100%"].$value).toBe(1);
  });

  it("skips variables with no export path and rejects pathless normalized tokens", () => {
    expect(normalizeFigmaVariables({
      variables: {
        unnamed: { name: "///", resolvedType: "COLOR", valuesByMode: { light: { r: 1, g: 1, b: 1, a: 1 } } }
      }
    })).toEqual([]);
    expect(isDesignTokenArray([{ ...tokens[0], path: [] }])).toBe(false);
  });

  it("resolves direct, chained, and cross-collection aliases while preserving mode policy", () => {
    const warnings: string[] = [];
    const result = normalizeFigmaVariables({
      variableCollections: {
        light: { name: "Light Colors", defaultModeId: "light", modes: [{ modeId: "light", name: "Light" }, { modeId: "dark", name: "Dark" }] },
        semantic: { name: "Semantic", defaultModeId: "light", modes: [{ modeId: "light", name: "Light" }, { modeId: "dark", name: "Dark" }] }
      },
      variables: {
        base: { name: "color/base", variableCollectionId: "light", resolvedType: "COLOR", valuesByMode: { light: { r: 1, g: 1, b: 1, a: 1 }, dark: { r: 0, g: 0, b: 0, a: 1 } } },
        direct: { name: "color/direct", variableCollectionId: "semantic", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "base" }, dark: { type: "VARIABLE_ALIAS", id: "base" } } },
        chained: { name: "color/chained", variableCollectionId: "semantic", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "direct" } } },
        fallback: { name: "color/fallback", variableCollectionId: "semantic", resolvedType: "COLOR", valuesByMode: { light: { r: 0.5, g: 0.5, b: 0.5, a: 1 } } }
      }
    }, { modeId: "missing", onAliasWarning: (name, reason) => warnings.push(`${reason}:${name}`) });

    expect(result.map((token) => `${token.name}:${JSON.stringify(token.value)}`)).toEqual([
      "color/base:{\"r\":255,\"g\":255,\"b\":255,\"a\":1}",
      "color/chained:{\"r\":255,\"g\":255,\"b\":255,\"a\":1}",
      "color/direct:{\"r\":255,\"g\":255,\"b\":255,\"a\":1}",
      "color/fallback:{\"r\":128,\"g\":128,\"b\":128,\"a\":1}"
    ]);
    expect(warnings).toEqual([]);
  });

  it("renders all Phase 1 formats from normalized tokens", () => {
    expect(tokens.map(generateVariableName)).toContain("color-brand-primary");
    expect(tokens.map(generateVariableName)).toContain("color-brand-secondary");
    expect(tokens.map(generateVariableName)).toContain("font-size-body");
    expect(renderTokensJson(tokens)).toContain('"name": "brand/secondary"');
    expect(renderTheme(tokens)).toContain('"secondary": "#ff000080"');
    expect(renderCssVariables(tokens)).toContain("--color-brand-secondary: #ff000080;");
    expect(renderScssVariables(tokens)).toContain("$color-brand-secondary: #ff000080;");
    expect(renderTailwindTheme(tokens)).toContain("--color-brand-secondary: #ff000080;");
    expect(renderDtcgJson(tokens)).toContain('"hex": "#ff0000"');
    expect(renderDtcgJson(tokens, { dtcg: "legacy" })).toContain('"$value": "#ff000080"');
  });

  it("renders numeric token types with correct units, names, and DTCG values", () => {
    const files = numericOutputFiles;
    expect(Object.keys(files)).toEqual(["tokens.json", "theme.ts", "variables.css", "tokens.scss", "tailwind.css", "tokens.dtcg.json"]);

    for (const output of [files["variables.css"], files["tokens.scss"], files["tailwind.css"]]) {
      expect(output).toContain("spacing-small: 8px;");
      expect(output).toContain("radius-medium: 8px;");
      expect(output).toContain("border-width-thin: 1px;");
      expect(output).toContain("size-icon: 20px;");
      expect(output).toContain(output === files["tailwind.css"] ? "--text-body: 16px;" : "font-size-body: 16px;");
      expect(output).toContain("opacity-disabled: 0.5;");
      expect(output).not.toContain("opacity-disabled: 0.5px;");
    }
    expect(files["theme.ts"]).toContain('"small": "8px"');
    expect(files["theme.ts"]).toContain('"medium": "8px"');
    expect(files["theme.ts"]).toContain('"thin": "1px"');
    expect(files["theme.ts"]).toContain('"icon": "20px"');
    expect(files["theme.ts"]).toContain('"body": "16px"');
    expect(files["theme.ts"]).toContain('"disabled": 0.5');
    expect(files["theme.ts"]).not.toContain('"disabled": "0.5"');

    const dtcg = JSON.parse(files["tokens.dtcg.json"]);
    expect(dtcg.spacing.small).toEqual({ $type: "dimension", $value: { value: 8, unit: "px" } });
    expect(dtcg.radius.medium).toEqual({ $type: "dimension", $value: { value: 8, unit: "px" } });
    expect(dtcg.radius["ExtraLarge - 28"]).toEqual({ $type: "dimension", $value: { value: 28, unit: "px" } });
    expect(dtcg.borderWidth.thin).toEqual({ $type: "dimension", $value: { value: 1, unit: "px" } });
    expect(dtcg.size.icon).toEqual({ $type: "dimension", $value: { value: 20, unit: "px" } });
    expect(dtcg.fontSize.body).toEqual({ $type: "dimension", $value: { value: 16, unit: "px" } });
    expect(dtcg.opacity.disabled).toEqual({ $type: "number", $value: 0.5 });

    expect(readVersionedTokens(JSON.parse(files["tokens.json"]))).toContainEqual(expect.objectContaining({
      name: "ExtraLarge - 28", path: ["radius", "ExtraLarge - 28"], type: "radius", value: 28
    }));
    expect(files["theme.ts"]).toContain('"extraLarge28": "28px"');
    for (const output of [files["variables.css"], files["tokens.scss"], files["tailwind.css"]]) {
      expect(output).toContain("radius-extra-large-28: 28px;");
    }
  });

  it("writes fixture exports for quick manual inspection", async () => {
    const outputDir = resolve(process.cwd(), "../../export-outputs/figma-float");
    await mkdir(outputDir, { recursive: true });
    await Promise.all(Object.entries(numericOutputFiles).map(([filename, contents]) =>
      writeFile(resolve(outputDir, filename), contents)
    ));

    await expect(readFile(resolve(outputDir, "variables.css"), "utf8")).resolves.toContain("--radius-extra-large-28: 28px;");
    await expect(readFile(resolve(outputDir, "tokens.dtcg.json"), "utf8")).resolves.toContain('"ExtraLarge - 28"');
  });

  it("finds stable added, changed, and removed diffs", () => {
    const old = [tokens[3], tokens[4]];
    const current = [{ ...tokens[3], value: 10 }, tokens[5]];
    expect(diffTokens(old, current).map(({ type, token }) => `${type}:${token.name}`)).toEqual(["added:radius/medium", "removed:spacing/layout/card/gap", "changed:spacing/small"]);
    expect(diffTokens(old, current).find(({ type }) => type === "changed")?.previous).toBe(tokens[3]);
  });

  it("reports a token that starts switching by mode as one change", () => {
    const before = [{ name: "Card", path: ["shadow", "Card"], type: "radius" as const, value: 1, collection: "c" }];
    const after = [{ ...before[0], mode: "Light", modes: [{ name: "Dark", value: 2 }] }];
    expect(diffTokens(before, after)).toEqual([{ type: "changed", token: after[0], previous: before[0] }]);
    expect(diffTokens(after, before).map(({ type }) => type)).toEqual(["changed"]);
    expect(diffTokens(before, [{ ...after[0], collection: "other" }]).map(({ type }) => type)).toEqual(["removed", "added"]);
  });

  it("warns when alias targets are missing, cyclic, or the wrong type", () => {
    const warnings: string[] = [];
    const result = normalizeFigmaVariables({
      variableCollections: { c: { name: "Brand", defaultModeId: "light", modes: [{ modeId: "light", name: "Light" }] } },
      variables: {
        missing: { name: "color/missing", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "none" } } },
        cycleA: { name: "color/cycle-a", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "cycleB" } } },
        cycleB: { name: "color/cycle-b", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "cycleA" } } },
        wrongTypeAlias: { name: "color/wrong-type", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "spacing" } } },
        spacing: { name: "spacing/base", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: 8 } }
      }
    }, { onAliasWarning: (name, reason, collection) => warnings.push(`${reason}:${name}:${collection ?? ""}`) });

    expect(result.map((token) => token.name)).toEqual(["spacing/base"]);
    expect(warnings).toEqual([
      "alias-target-missing:color/missing:Brand",
      "alias-cycle:color/cycle-a:Brand",
      "alias-cycle:color/cycle-b:Brand",
      "alias-type-mismatch:color/wrong-type:Brand"
    ]);
  });

  it("skips alias targets without the selected mode instead of falling back to another mode", () => {
    const warnings: string[] = [];
    const result = normalizeFigmaVariables({
      variableCollections: { c: { name: "Brand", defaultModeId: "dark", modes: [{ modeId: "light", name: "Light" }, { modeId: "dark", name: "Dark" }] } },
      variables: {
        alias: { name: "color/alias", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { dark: { type: "VARIABLE_ALIAS", id: "base" } } },
        base: { name: "color/base", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 } } }
      }
    }, { onAliasWarning: (name, reason, collection) => warnings.push(`${reason}:${name}:${collection ?? ""}`) });

    // The alias selected dark mode, so using base.light would mix modes silently.
    expect(result.map((token) => token.name)).toEqual(["color/base"]);
    expect(result).not.toContainEqual(expect.objectContaining({ name: "color/alias", value: { r: 255, g: 0, b: 0, a: 1 } }));
    expect(warnings).toEqual(["alias-mode-mismatch:color/base (mode: dark):Brand"]);
  });

  it("resolves aliases into another collection with that collection's default mode", () => {
    const warnings: string[] = [];
    const result = normalizeFigmaVariables({
      variableCollections: {
        primitives: { name: "Primitives", defaultModeId: "value", modes: [{ modeId: "value", name: "Value" }] },
        semantic: { name: "Semantic", defaultModeId: "light", modes: [{ modeId: "light", name: "Light" }, { modeId: "dark", name: "Dark" }] }
      },
      variables: {
        red: { name: "color/red", variableCollectionId: "primitives", resolvedType: "COLOR", valuesByMode: { value: { r: 1, g: 0, b: 0, a: 1 } } },
        danger: { name: "color/danger", variableCollectionId: "semantic", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "red" }, dark: { type: "VARIABLE_ALIAS", id: "red" } } }
      }
    }, { onAliasWarning: (name, reason) => warnings.push(`${reason}:${name}`) });

    expect(result).toContainEqual(expect.objectContaining({ name: "color/danger", mode: "Light", value: { r: 255, g: 0, b: 0, a: 1 } }));
    expect(warnings).toEqual([]);
  });

  it("rejects invalid exports, duplicate paths, and invalid normalized tokens", () => {
    expect(isDesignTokenArray(tokens)).toBe(true);
    expect(isDesignTokenArray([{ name: "a", path: ["a"], type: "number", value: 1 }])).toBe(false);
    expect(() => renderTheme(tokens, "not-valid")).toThrow("Invalid TypeScript export name");
    expect(() => renderTheme([tokens[0], tokens[0]])).toThrow("Duplicate theme path");
    expect(() => renderDtcgJson([tokens[0], tokens[0]])).toThrow("Duplicate DTCG path");
  });

  it("moves a token that is also a group, and keeps its name in CSS", () => {
    const token = (path: string, value: number, alias?: string): DesignToken => ({ name: path, path: path.split("/"), type: "spacing", value, ...(alias ? { alias } : {}) });
    const tokens = [token("spacing/a", 8), token("spacing/a/b", 4), token("spacing/c", 8, "spacing/a")];
    for (const list of [tokens, [...tokens].reverse()]) {
      expect(renderTheme(list)).toContain('"default": "8px"');
      const dtcg = JSON.parse(renderDtcgJson(list));
      expect(dtcg.spacing.a.default.$value).toEqual({ value: 8, unit: "px" });
      expect(dtcg.spacing.a.b.$value).toEqual({ value: 4, unit: "px" });
      expect(dtcg.spacing.c.$value).toBe("{spacing.a.default}");
      expect(renderCssVariables(list)).toContain("--spacing-a: 8px;");
    }
    // "default" is taken here.
    expect(JSON.parse(renderDtcgJson([...tokens, token("spacing/a/default", 1)])).spacing.a.default2.$value.value).toBe(8);
  });

  it("keeps names apart that only become the same in one format", () => {
    const token = (path: string, value: number): DesignToken => ({ name: path, path: path.split("/"), type: "spacing", value });
    const tokens = [token("spacing/space-1-5", 6), token("spacing/space-15", 60), token("spacing/1.5", 7), token("spacing/1_5", 8)];
    for (const list of [tokens, [...tokens].reverse()]) {
      const theme = renderTheme(list);
      expect(theme).toContain('"space_1_5": "6px"');
      expect(theme).toContain('"space_15": "60px"');
      const { spacing } = JSON.parse(renderDtcgJson(list));
      expect([spacing["1-dot-5"].$value.value, spacing["1_5"].$value.value]).toEqual([7, 8]);
    }
  });

  it("leaves out a variable or mode whose name is taken, and exports the rest", () => {
    const skipped: string[] = [];
    const color = { r: 1, g: 0, b: 0 };
    const result = normalizeFigmaVariables({
      variableCollections: { c: { name: "Colors", defaultModeId: "l", modes: [{ modeId: "l", name: "Light" }, { modeId: "d", name: "Dark" }, { modeId: "e", name: "dark" }] } },
      variables: { ...Object.fromEntries(["Blue/100", "blue-100", "Red"].map((name) => [name, {
        name, variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { l: color, d: { ...color, g: 1 }, e: { ...color, b: 1 } }
      }])), link: { name: "link", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { l: { type: "VARIABLE_ALIAS", id: "blue-100" } } } }
    }, { onUnsupported: (name, reason, collection) => skipped.push(`${reason}: ${name}, ${collection}`) });
    expect(result.map(({ name }) => name)).toEqual(["Blue/100", "link", "Red"]);
    expect(result[0].modes).toEqual([{ name: "Dark", value: { r: 255, g: 255, b: 0, a: 1 } }]);
    expect(skipped).toEqual(["duplicate-mode: dark (same as Dark), Colors", "duplicate-name: blue-100 (same as Blue/100), Colors"]);
    for (const render of [renderCssVariables, renderTailwindTheme, renderScssVariables, renderTheme, renderDtcgJson]) expect(() => render(result)).not.toThrow();
    expect(renderCssVariables(result)).toContain("--color-link: #ff0000;");
  });


  it("renders __proto__ paths without mutating Object.prototype", () => {
    const token: DesignToken = { name: "__proto__/polluted", path: ["__proto__", "polluted"], type: "spacing", value: 1 };
    const output = JSON.parse(renderDtcgJson([token]));

    expect(Object.getOwnPropertyDescriptor(output, "__proto__")?.value.polluted).toEqual({ $type: "dimension", $value: { value: 1, unit: "px" } });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("upgradeLegacyTokens", () => {
  it("converts hex colors and classifies number tokens by name or collection, keeping the first mode per collection", () => {
    expect(upgradeLegacyTokens([
      { name: "Background/default", path: ["Background", "default"], type: "color", value: "#191a1a", collection: "Color Palette", mode: "Dark" },
      { name: "Background/default", path: ["Background", "default"], type: "color", value: "#ffffff", collection: "Color Palette", mode: "White" },
      { name: "Overlay", path: ["Overlay"], type: "color", value: "#00000033" },
      { name: "ExtraLarge - 28", path: ["ExtraLarge - 28"], type: "number", value: 28, collection: "Shape" },
      { name: "spacing/base", path: ["spacing", "base"], type: "number", value: 8 },
      { name: "opacity/half", path: ["opacity", "half"], type: "opacity", value: 0.5 }
    ])).toEqual([
      { name: "Background/default", path: ["Background", "default"], type: "color", value: { r: 25, g: 26, b: 26, a: 1 }, collection: "Color Palette", mode: "Dark" },
      { name: "Overlay", path: ["Overlay"], type: "color", value: { r: 0, g: 0, b: 0, a: 0.2 } },
      { name: "ExtraLarge - 28", path: ["ExtraLarge - 28"], type: "radius", value: 28, collection: "Shape" },
      { name: "spacing/base", path: ["spacing", "base"], type: "spacing", value: 8 },
      { name: "opacity/half", path: ["opacity", "half"], type: "opacity", value: 0.5 }
    ]);
  });

  it("rejects unknown shapes and unclassifiable numbers", () => {
    expect(upgradeLegacyTokens({})).toBeUndefined();
    expect(upgradeLegacyTokens([{ name: "x", path: ["x"], type: "color", value: "red" }])).toBeUndefined();
    expect(() => upgradeLegacyTokens([{ name: "Misc", path: ["Misc"], type: "number", value: 3 }]))
      .toThrow("Cannot classify legacy number token: Misc");
  });
});

describe("modes and aliases", () => {
  const color = (value: number) => ({ r: value, g: value, b: value, a: 1 });
  const alias = (id: string) => ({ type: "VARIABLE_ALIAS", id });
  const variable = (name: string, variableCollectionId: string, valuesByMode: Record<string, unknown>, extra = {}) =>
    ({ name, variableCollectionId, resolvedType: typeof Object.values(valuesByMode)[0] === "number" ? "FLOAT" : "COLOR", valuesByMode, ...extra });
  const collection = (name: string, ...modes: string[]) => ({ name, defaultModeId: modes[0], modes: modes.map((mode) => ({ modeId: mode, name: mode })) });
  const themed = normalizeFigmaVariables({
    variableCollections: { p: collection("Primitives", "Value"), t: collection("Theme", "Light", "Dark"), c: collection("Component", "Default"), d: collection("Density", "Cozy", "Compact") },
    variables: {
      white: variable("color/white", "p", { Value: color(1) }),
      black: variable("color/black", "p", { Value: color(0) }),
      bg: variable("color/bg", "t", { Light: alias("white"), Dark: alias("black") }),
      card: variable("color/card", "c", { Default: alias("bg") }),
      gap: variable("spacing/gap", "d", { Cozy: 16, Compact: 8 })
    }
  });

  it("keeps every mode and the alias path", () => {
    expect(themed.find(({ name }) => name === "color/bg")).toMatchObject({
      value: { r: 255 }, alias: "color/white", mode: "Light", modes: [{ name: "Dark", value: { r: 0 }, alias: "color/black" }]
    });
    expect(readVersionedTokens(JSON.parse(renderTokensJson(themed)))).toEqual(themed);
    expect(isDesignTokenArray([{ ...themed[0], modes: [{ name: "Dark", value: "#000" }] }])).toBe(false);
  });

  it("renders one CSS block per mode and declares dependent tokens again in it", () => {
    const [root, ...blocks] = renderCssVariables(themed).split("\n\n");
    expect(root).toContain("--color-bg: var(--color-white);");
    expect(root).toContain("--color-card: var(--color-bg);");
    const dark = blocks.find((block) => block.startsWith('[data-theme~="dark"] {'));
    expect(dark).toContain("--color-bg: var(--color-black);");
    expect(dark).toContain("--color-card: var(--color-bg);");
    expect(dark).not.toContain("--spacing-gap");
    expect(dark).not.toContain("--color-white:");
    expect(blocks.map((block) => block.split(" {")[0]).sort()).toEqual(["compact", "cozy", "dark", "light"].map((mode) => `[data-theme~="${mode}"]`));
  });

  it("uses a custom mode selector and escapes a leading digit", () => {
    expect(renderCssVariables(themed, { modeSelector: ".{mode}" })).toContain("\n.dark {");
    const token: DesignToken = { ...themed.find(({ name }) => name === "spacing/gap") as DesignToken, modes: [{ name: "2xl", value: 32 }] };
    expect(renderCssVariables([token], { modeSelector: ".{mode}" })).toContain("\n.\\32 xl {");
    expect(() => renderCssVariables(themed, { modeSelector: ".dark" })).toThrow("must contain {mode}");
  });

  it("renders modes in the other formats", () => {
    expect(renderTailwindTheme(themed)).toMatch(/^@theme \{[^}]*--color-bg: var\(--color-white\);/);
    expect(renderScssVariables(themed)).toContain('  "dark": (\n    "color-card": #000000,\n    "color-bg": #000000,\n  ),');
    expect(renderTheme(themed)).toContain("export const themeModes = {");
    const dtcg = JSON.parse(renderDtcgJson(themed));
    expect(dtcg.color.bg).toEqual({ $type: "color", $value: "{color.white}", $extensions: { "figma-token": { mode: "Light", modes: { Dark: "{color.black}" } } } });
  });

  it("falls back to the value when the alias target is missing, ambiguous, or has another unit", () => {
    const token: DesignToken = { name: "opacity/a", path: ["opacity", "a"], type: "opacity", value: 0.5, alias: "spacing/x" };
    expect(renderCssVariables([token])).toContain("--opacity-a: 0.5;");
    expect(renderCssVariables([token, { name: "spacing/x", path: ["spacing", "x"], type: "spacing", value: 0.5 }])).toContain("--opacity-a: 0.5;");
  });

  it("redeclares a themed token in another theme's block when all its modes share one target", () => {
    const result = normalizeFigmaVariables({
      variableCollections: { b: collection("Brand", "A", "B"), t: collection("Theme", "Light", "Dark") },
      variables: {
        brand: variable("color/brand", "b", { A: color(1), B: color(0) }),
        action: variable("color/action", "t", { Light: alias("brand"), Dark: alias("brand") }),
        text: variable("color/text", "t", { Light: alias("brand"), Dark: color(1) })
      }
    });
    const block = renderCssVariables(result).split("\n\n").find((candidate) => candidate.startsWith('[data-theme~="b"]'));
    expect(block).toContain("--color-action: var(--color-brand);");
    // Its value depends on Light/Dark as well, so this block must not override the Dark one.
    expect(block).not.toContain("--color-text");
  });

  it("adds the collection name when collections share a token name, and links aliases to the right one", () => {
    const result = normalizeFigmaVariables({
      variableCollections: { m: collection("Mobile", "Value"), d: collection("Desktop", "Value") },
      variables: {
        m: variable("md", "m", { Value: 8 }, { scopes: ["GAP"] }),
        d: variable("md", "d", { Value: 16 }, { scopes: ["GAP"] }),
        c1: variable("color/bg", "m", { Value: color(1) }),
        c2: variable("color/bg", "d", { Value: alias("c1") })
      }
    });
    const css = renderCssVariables(result);
    expect(css).toContain("--spacing-mobile-md: 8px;");
    expect(css).toContain("--spacing-desktop-md: 16px;");
    expect(css).toContain("--color-desktop-bg: var(--color-mobile-bg);");
    expect(() => renderDtcgJson(result)).not.toThrow();
    expect(() => renderTheme(result)).not.toThrow();
  });

  it("drops the noise of Figma's 32-bit floats", () => {
    const result = normalizeFigmaVariables({
      variableCollections: { c: collection("Misc", "Value") },
      variables: {
        a: variable("opacity/disabled", "c", { Value: Math.fround(0.4) }),
        b: variable("spacing/half", "c", { Value: 0.5 }),
        c: variable("size/large", "c", { Value: 16777216 }),
        e: variable("size/precise", "c", { Value: 1234567.5 }),
        d: variable("color/overlay", "c", { Value: { r: 0, g: 0, b: 0, a: Math.fround(0.6) } })
      }
    });
    expect(Object.fromEntries(result.map(({ name, value }) => [name, value]))).toEqual({
      "opacity/disabled": 0.4, "spacing/half": 0.5, "size/large": 16777216, "size/precise": 1234567.5, "color/overlay": { r: 0, g: 0, b: 0, a: 0.6 }
    });
  });

  it("keeps breakpoint-style mode names apart", () => {
    const token: DesignToken = { name: "spacing/a", path: ["spacing", "a"], type: "spacing", value: 1, mode: "<768", modes: [{ name: ">768", value: 2 }] };
    expect(renderCssVariables([token])).toMatch(/~="lt-768"[\s\S]*~="gt-768"/);
  });

  it("matches the mode by name across collections", () => {
    const result = normalizeFigmaVariables({
      variableCollections: { t: collection("Theme", "Light", "Dark"), c: { name: "Component", defaultModeId: "1", modes: [{ modeId: "1", name: "Light" }, { modeId: "2", name: "Dark" }] } },
      variables: { bg: variable("color/bg", "t", { Light: color(1), Dark: color(0) }), card: variable("color/card", "c", { 1: alias("bg"), 2: alias("bg") }) }
    });
    expect(result.find(({ name }) => name === "color/card")?.modes).toEqual([{ name: "Dark", value: { r: 0, g: 0, b: 0, a: 1 }, alias: "color/bg" }]);
  });

  it("resolves library variables without exporting them or linking to a local token of the same name", () => {
    const result = normalizeFigmaVariables({
      variableCollections: { t: collection("Theme", "Light"), lib: collection("Library", "Value") },
      variables: {
        local: variable("color/link", "t", { Light: alias("lib") }),
        same: variable("color/brand", "t", { Light: color(1) }),
        lib: variable("color/brand", "lib", { Value: color(0) }, { remote: true })
      }
    });
    expect(result.map(({ name }) => name)).toEqual(["color/brand", "color/link"]);
    expect(renderCssVariables(result)).toContain("--color-link: #000000;");
  });

  it("warns and drops only the mode that cannot be resolved", () => {
    const warnings: string[] = [];
    const [token] = normalizeFigmaVariables({
      variableCollections: { t: collection("Theme", "Light", "Dark") },
      variables: { bg: variable("color/bg", "t", { Light: color(1), Dark: alias("gone") }) }
    }, { onAliasWarning: (name, reason) => warnings.push(`${reason}:${name}`) });
    expect(token.modes).toBeUndefined();
    expect(warnings).toEqual(["alias-target-missing:color/bg (mode: Dark)"]);
  });

  it("classifies numbers by scope and common names, and ignores mixed scopes", () => {
    const result = normalizeFigmaVariables({
      variableCollections: { c: collection("Misc", "Value") },
      variables: {
        a: variable("Card", "c", { Value: 4 }, { scopes: ["CORNER_RADIUS"] }),
        b: variable("Space/400", "c", { Value: 16 }, { scopes: ["ALL_SCOPES"] }),
        c: variable("Mixed", "c", { Value: 1 }, { scopes: ["GAP", "CORNER_RADIUS"] })
      }
    });
    expect(result.map(generateVariableName)).toEqual(["radius-card", "spacing-space-400"]);
  });

  it("keeps non-Latin names and rejects names that become the same", () => {
    const token = (name: string): DesignToken => ({ name, path: name.split("/"), type: "color", value: { r: 0, g: 0, b: 0, a: 1 } });
    expect(renderCssVariables([token("color/기본"), token("color/배경")])).toContain("--color-기본: #000000;\n  --color-배경: #000000;");
    expect(renderTheme([token("color/기본")])).toContain('"기본"');
    expect(() => renderCssVariables([token("color/a-b"), token("color/a/b")])).toThrow("Duplicate variable name --color-a-b: color/a-b, color/a/b");
  });

  describe("typography", () => {
    const text = (name: string, resolvedType: "FLOAT" | "STRING", value: unknown, scopes = ["ALL_SCOPES"]) =>
      variable(name, "c", { Value: value }, { resolvedType, scopes });
    const normalize = (variables: Record<string, unknown>, options = {}) =>
      normalizeFigmaVariables({ variableCollections: { c: collection("Typography", "Value") }, variables }, options);

    it("classifies by name, folders, scope, and last part", () => {
      const result = normalize({
        a: text("fontWeight/bold", "FLOAT", 700),
        b: text("font/family/sans", "STRING", "Inter"),
        c: text("font/size/body", "FLOAT", 16),
        d: text("leading/body", "FLOAT", 24),
        e: text("Wide", "FLOAT", 1, ["LETTER_SPACING"]),
        f: text("heading/line-height", "FLOAT", 32),
        g: text("Strong", "STRING", "Semi Bold", ["FONT_STYLE"])
      });
      expect(Object.fromEntries(result.map((token) => [generateVariableName(token), token.value]))).toEqual({
        "font-weight-bold": 700, "font-family-sans": "Inter", "font-size-body": 16, "line-height-body": 24,
        "letter-spacing-wide": 1, "line-height-heading": 32, "font-weight-strong": 600
      });
      expect(isDesignTokenArray(result)).toBe(true);
    });

    it("keeps names apart when shortening would make them equal", () => {
      const names = (variables: Record<string, unknown>) => normalize(variables).map(generateVariableName).sort();
      expect(names({ a: text("font/size/body", "FLOAT", 16), b: text("fontSize/body", "FLOAT", 18) })).toEqual(["font-size-body", "font-size-font-size-body"]);
      expect(names({ a: text("font/size/body", "FLOAT", 16, ["FONT_SIZE"]), b: text("body", "FLOAT", 18, ["FONT_SIZE"]) })).toEqual(["font-size-body", "font-size-font-size-body"]);
      expect(names({ a: text("fontFamily/sans", "STRING", "Inter"), b: text("sans", "STRING", "Inter", ["FONT_FAMILY"]) })).toEqual(["font-family-sans", "font-family-typography-sans"]);
    });

    it("lets a clear collection name win over words with other meanings", () => {
      const nameIn = (collectionName: string, name: string) => normalizeFigmaVariables({
        variableCollections: { c: collection(collectionName, "Value") }, variables: { a: text(name, "FLOAT", 2) }
      }).map(({ type }) => type)[0];
      expect(nameIn("Spacing", "leading/xs")).toBe("spacing");
      expect(nameIn("Stroke", "weight/thin")).toBe("borderWidth");
      expect(nameIn("Font Size & Line Height", "h1")).toBe("fontSize");
      expect(nameIn("Font Size and Weight", "h1")).toBe("fontSize");
      expect(nameIn("Line Height", "h1")).toBe("lineHeight");
      expect(nameIn("Letter Spacing", "h1")).toBe("letterSpacing");
    });

    it("reports strings that are not fonts or weights", () => {
      const skipped: string[] = [];
      normalize({ a: text("label", "STRING", "Hi"), b: text("fontWeight/x", "STRING", "Bold Italic"), c: text("size/x", "STRING", "1") },
        { onUnsupported: (name: string, reason: string) => skipped.push(`${reason}:${name}`) });
      expect(skipped.sort()).toEqual(["unsupported-type:fontWeight/x", "unsupported-type:label", "unsupported-type:size/x"]);
    });

    it("renders units, font lists, and Tailwind names", () => {
      const result = normalize({
        a: text("fontFamily/sans", "STRING", "Pretendard Variable, -apple-system, sans-serif"),
        b: text("fontWeight/bold", "FLOAT", 700),
        c: text("lineHeight/body", "FLOAT", 24),
        d: text("lineHeight/tight", "FLOAT", 1.25),
        e: text("letterSpacing/tight", "FLOAT", -0.5)
      });
      const families = '"Pretendard Variable", -apple-system, sans-serif';
      expect(renderCssVariables(result)).toBe(`:root {\n  --font-family-sans: ${families};\n  --font-weight-bold: 700;\n  --letter-spacing-tight: -0.5px;\n  --line-height-body: 24px;\n  --line-height-tight: 1.25;\n}\n`);
      expect(renderTailwindTheme(result)).toBe(`@theme {\n  --font-sans: ${families};\n  --font-weight-bold: 700;\n  --tracking-tight: -0.5px;\n  --leading-body: 24px;\n  --leading-tight: 1.25;\n}\n`);
      expect(renderTheme(result)).toContain('"bold": 700');
      expect(JSON.parse(renderDtcgJson(result))).toEqual({
        fontFamily: { sans: { $type: "fontFamily", $value: ["Pretendard Variable", "-apple-system", "sans-serif"] } },
        fontWeight: { bold: { $type: "fontWeight", $value: 700 } },
        lineHeight: { body: { $type: "dimension", $value: { value: 24, unit: "px" } }, tight: { $type: "number", $value: 1.25 } },
        letterSpacing: { tight: { $type: "dimension", $value: { value: -0.5, unit: "px" } } }
      });
    });

    it("escapes font names and keeps lists in one SCSS map entry", () => {
      const token: DesignToken = { name: "fontFamily/x", path: ["fontFamily", "x"], type: "fontFamily", value: 'A";}#{b}\\', mode: "Light", modes: [{ name: "Dark", value: "Inter, serif" }] };
      expect(renderCssVariables([token])).toContain('--font-family-x: "A\\";}\\#{b}\\\\";');
      expect(renderScssVariables([token])).toContain('"font-family-x": (Inter, serif),');
    });

    it("does not link a line height ratio to a px token", () => {
      const px: DesignToken = { name: "size/x", path: ["size", "x"], type: "size", value: 1.5 };
      const ratio: DesignToken = { name: "lineHeight/x", path: ["lineHeight", "x"], type: "lineHeight", value: 1.5, alias: "size/x" };
      expect(renderCssVariables([px, ratio])).toContain("--line-height-x: 1.5;");
    });
  });

  it("converts percent opacity in every mode, and keeps files that already use fractions", () => {
    const run = (light: number, dark: number) => normalizeFigmaVariables({
      variableCollections: { c: collection("Theme", "Light", "Dark") },
      variables: {
        a: variable("opacity/a", "c", { Light: light, Dark: dark }, { resolvedType: "FLOAT" }),
        b: variable("opacity/b", "c", { Light: 1, Dark: 0 }, { resolvedType: "FLOAT" })
      }
    }).map(({ value, modes }) => [value, modes?.[0].value]);
    expect(run(7, 55)).toEqual([[0.07, 0.55], [0.01, 0]]);
    expect(run(0.5, 0.7)).toEqual([[0.5, 0.7], [1, 0]]);
  });

  it("names the token type a newer Plugin wrote", () => {
    expect(unknownTokenType([tokens[0], { ...tokens[1], type: "gradient" }])).toBe("gradient");
    expect(unknownTokenType(tokens)).toBeUndefined();
  });
});

describe("system color scheme", () => {
  it("wraps light and dark in the media query and keeps other modes on the attribute", () => {
    const tokens: DesignToken[] = [
      { name: "color/bg", path: ["color", "bg"], type: "color", value: { r: 255, g: 255, b: 255, a: 1 }, mode: "Light", modes: [{ name: "Dark", value: { r: 0, g: 0, b: 0, a: 1 } }] },
      { name: "spacing/md", path: ["spacing", "md"], type: "spacing", value: 8, mode: "Cozy", modes: [{ name: "Compact", value: 4 }] }
    ];
    const css = renderCssVariables(tokens, { modeSelector: "@media (prefers-color-scheme: {mode})" });
    expect(css).toContain("@media (prefers-color-scheme: dark) {\n  :root {\n    --color-bg: #000000;\n  }\n}");
    expect(css).toContain('[data-theme~="compact"] {\n  --spacing-md: 4px;');
  });
});
