import { expect, it, vi } from "vitest";
import { createExports, exportVariables, missingAliasIds } from "./exportVariables.js";

it("converts Plugin API variables with the shared core", () => {
  expect(exportVariables(
    [{ id: "c", name: "Brand", modes: [{ modeId: "light", name: "Light" }] }],
    [{ id: "v", name: "color/primary", description: "", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 } } }]
  )).toEqual([{ name: "color/primary", path: ["color", "primary"], type: "color", value: { r: 255, g: 0, b: 0, a: 1 }, collection: "Brand", mode: "Light" }]);
});

it("creates files that can be downloaded directly", () => {
  const result = createExports(
    [{ id: "c", name: "Brand", modes: [{ modeId: "light", name: "Light" }] }],
    [{ id: "v", name: "spacing/base", description: "", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: 8 } }]
  );
  expect(result.count).toBe(1);
  expect(result.typeCounts).toEqual({ color: 0, spacing: 1, radius: 0, borderWidth: 0, size: 0, fontFamily: 0, fontWeight: 0, lineHeight: 0, letterSpacing: 0, fontSize: 0, opacity: 0, typography: 0, shadow: 0 });
  expect(result.files["tokens.json"]).toContain('"value": 8');
  expect(result.files["theme.ts"]).toContain('"base": "8px"');
  expect(Object.keys(result.files)).toEqual(["tokens.json", "theme.ts", "variables.css", "tokens.scss", "tailwind.css", "tokens.dtcg.json"]);
});

it("lists changes since the saved baseline", () => {
  const collections = [{ id: "c", name: "Brand", modes: [{ modeId: "light", name: "Light" }] }];
  const variable = { id: "v", name: "spacing/base", description: "", variableCollectionId: "c", resolvedType: "FLOAT" as const, valuesByMode: { light: 8 } };
  const baseline = exportVariables(collections, [variable]);
  expect(createExports(collections, [variable]).changes).toBeNull();
  expect(createExports(collections, [variable], baseline).changes).toEqual([]);
  const changes = createExports(collections, [{ ...variable, valuesByMode: { light: 12 } }], baseline).changes;
  expect(changes?.map(({ type, token, previous }) => [type, token.value, previous?.value])).toEqual([["changed", 12, 8]]);
});

it("exports border widths and sizes from Plugin variables", () => {
  const result = createExports(
    [
      { id: "border", name: "Border Width", modes: [{ modeId: "light", name: "Light" }] },
      { id: "size", name: "Size", modes: [{ modeId: "light", name: "Light" }] }
    ],
    [
      { id: "border", name: "Hairline", description: "", variableCollectionId: "border", resolvedType: "FLOAT", valuesByMode: { light: 0.5 } },
      { id: "size", name: "Avatar", description: "", variableCollectionId: "size", resolvedType: "FLOAT", valuesByMode: { light: 32 } }
    ]
  );

  expect(result.typeCounts).toMatchObject({ borderWidth: 1, size: 1 });
  expect(result.files["theme.ts"]).toContain('"borderWidth": {\n    "hairline": "0.5px"');
  expect(result.files["theme.ts"]).toContain('"size": {\n    "avatar": "32px"');
  expect(result.files["tokens.dtcg.json"]).toContain('"$type": "dimension"');
  expect(result.files["variables.css"]).toContain("--border-width-hairline: 0.5px;");
  expect(result.files["variables.css"]).toContain("--size-avatar: 32px;");
});

it("keeps existing Plugin exports and fallback classifications unchanged", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const result = createExports(
    [
      { id: "spacing", name: "Spacing", modes: [{ modeId: "light", name: "Light" }] },
      { id: "shape", name: "Shape", modes: [{ modeId: "light", name: "Light" }] },
      { id: "text", name: "Text Styles", modes: [{ modeId: "light", name: "Light" }] },
      { id: "opacity", name: "Opacity", modes: [{ modeId: "light", name: "Light" }] },
      { id: "borderColors", name: "Border Colors", modes: [{ modeId: "light", name: "Light" }] }
    ],
    [
      { id: "color", name: "color/primary", description: "", variableCollectionId: "spacing", resolvedType: "COLOR", valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 } } },
      { id: "spacing", name: "Grid", description: "", variableCollectionId: "spacing", resolvedType: "FLOAT", valuesByMode: { light: 8 } },
      { id: "radius", name: "Small", description: "", variableCollectionId: "shape", resolvedType: "FLOAT", valuesByMode: { light: 4 } },
      { id: "fontSize", name: "Body", description: "", variableCollectionId: "text", resolvedType: "FLOAT", valuesByMode: { light: 16 } },
      { id: "opacity", name: "Disabled", description: "", variableCollectionId: "opacity", resolvedType: "FLOAT", valuesByMode: { light: 0.5 } },
      { id: "borderColor", name: "Divider", description: "", variableCollectionId: "borderColors", resolvedType: "FLOAT", valuesByMode: { light: 1 } }
    ]
  );

  expect(result.typeCounts).toEqual({ color: 1, spacing: 1, radius: 1, borderWidth: 0, size: 0, fontFamily: 0, fontWeight: 0, lineHeight: 0, letterSpacing: 0, fontSize: 1, opacity: 1, typography: 0, shadow: 0 });
  expect(result.warnings).toEqual(["unclassified FLOAT variable skipped: Divider (collection: Border Colors)"]);
  expect(result.files["theme.ts"]).toContain('"fontSize": {\n    "body": "16px"');
  expect(result.files["theme.ts"]).not.toContain('"borderWidth"');
  expect(result.files["theme.ts"]).not.toContain('"size"');
  expect(result.files["variables.css"]).toContain("--color-primary: #ff0000;");
  expect(result.files["variables.css"]).toContain("--font-size-body: 16px;");
  expect(result.files["tokens.dtcg.json"]).toContain('"$type": "number"');
  warn.mockRestore();
});

it("classifies unprefixed FLOAT variables from collection names", () => {
  const result = createExports(
    [{ id: "c", name: "Shape", modes: [{ modeId: "light", name: "Light" }] }],
    [{ id: "v", name: "ExtraLarge - 28", description: "", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: 28 } }]
  );
  expect(result.count).toBe(1);
  expect(result.typeCounts.radius).toBe(1);
  expect(result.warnings).toEqual([]);
  expect(result.files["theme.ts"]).toContain('"radius": {\n    "extraLarge28": "28px"');
  expect(result.files["tokens.dtcg.json"]).toContain('"radius": {\n    "ExtraLarge - 28":');
  expect(result.files["variables.css"]).toContain("--radius-extra-large-28: 28px;");
});

it("warns when FLOAT variables cannot be classified by name", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const result = createExports(
    [{ id: "c", name: "Unknown", modes: [{ modeId: "light", name: "Light" }] }],
    [{ id: "v", name: "ExtraLarge - 28", description: "", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: 28 } }]
  );
  expect(result.count).toBe(0);
  expect(result.warnings).toEqual(["unclassified FLOAT variable skipped: ExtraLarge - 28 (collection: Unknown)"]);
  expect(result.skippedVariables).toEqual(["ExtraLarge - 28"]);
  expect(result.skipped).toEqual([{ name: "ExtraLarge - 28", reason: "unclassified-float", collection: "Unknown" }]);
  expect(warn).toHaveBeenCalledWith("unclassified FLOAT variable skipped: ExtraLarge - 28 (collection: Unknown)");
  warn.mockRestore();
});

it("finds alias targets that are not in the list", () => {
  const variable = { id: "v", name: "color/a", description: "", variableCollectionId: "c", resolvedType: "COLOR" as const };
  expect(missingAliasIds([
    { ...variable, valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "w" }, dark: { type: "VARIABLE_ALIAS", id: "lib" } } },
    { ...variable, id: "w", valuesByMode: { light: { r: 1, g: 1, b: 1, a: 1 } } }
  ])).toEqual(["lib"]);
});

it("exports styles and loads the library variables they use", () => {
  const boundVariables = { color: { type: "VARIABLE_ALIAS", id: "library" } };
  const styles = [
    { type: "EFFECT" as const, name: "Card", effects: [{ type: "DROP_SHADOW", visible: true, radius: 4, offset: { x: 0, y: 1 }, color: { r: 0, g: 0, b: 0, a: 1 }, boundVariables }] },
    { type: "EFFECT" as const, name: "Glass", effects: [{ type: "LAYER_BLUR", radius: 4 }] }
  ];
  expect(missingAliasIds([], styles)).toEqual(["library"]);
  const result = createExports([], [], null, styles);
  expect(result.files["variables.css"]).toContain("--shadow-card: 0px 1px 4px 0px #000000;");
  expect(result.skipped).toEqual([{ name: "Glass", reason: "unsupported-style", collection: "Effect styles" }]);
});

it("exports every file when names clash", () => {
  const color = { r: 1, g: 0, b: 0, a: 1 };
  const names = ["primary", "primary/hover", "Blue/100", "blue-100"];
  const variables = names.map((name) => ({ id: name, name, description: "", variableCollectionId: "c", resolvedType: "COLOR" as const, valuesByMode: { m: color } }));
  const { count, skipped, files } = createExports([{ id: "c", name: "Colors", modes: [{ modeId: "m", name: "Value" }] }], variables);
  expect(count).toBe(3);
  expect(skipped).toEqual([{ name: "blue-100 (same as Blue/100)", reason: "duplicate-name", collection: "Colors" }]);
  expect(JSON.parse(files["tokens.dtcg.json"]).primary.default.$type).toBe("color");
});
