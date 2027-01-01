// The test document. Ids, modes, scopes, and 32-bit color values of "Colors" and "Space" were read from a real Figma file on 2027-01-01.
// Tests change it in place, like a designer editing the file.

const rgba = (r, g, b, a = 1) => ({ r: Math.fround(r), g: Math.fround(g), b: Math.fround(b), a });
export const alias = (id) => ({ type: "VARIABLE_ALIAS", id });

const colors = "VariableCollectionId:1:2";
const space = "VariableCollectionId:1:8";
const library = "VariableCollectionId:abc/9:1";

const variable = (id, name, variableCollectionId, resolvedType, valuesByMode, scopes, remote = false) =>
  ({ id: `VariableID:${id}`, name, description: "", variableCollectionId, resolvedType, valuesByMode, scopes, remote });
const color = (id, name, light, dark, otherDark) => variable(id, name, colors, "COLOR", { "1:0": light, "1:1": dark, "1:2": otherDark }, ["ALL_FILLS"]);
const gap = (id, name, value) => variable(id, name, space, "FLOAT", { "1:3": value }, ["GAP"]);

let nextId = 1;
const node = (type, name, boundVariables = {}, children = [], extra = {}) => ({ id: `2:${nextId++}`, type, name, boundVariables, children, ...extra });
const text = (name, id) => node("TEXT", name, { fills: [alias(`VariableID:${id}`)] });

export function createDocument() {
  nextId = 1;
  return {
    collections: [
      { id: colors, name: "Colors", defaultModeId: "1:0", modes: [{ name: "Light", modeId: "1:0" }, { name: "Dark", modeId: "1:1" }, { name: "dark", modeId: "1:2" }] },
      { id: space, name: "Space", defaultModeId: "1:3", modes: [{ name: "Value", modeId: "1:3" }] }
    ],
    variables: [
      color("1:3", "primary", rgba(1, 0, 0), rgba(1, 0, 0.5), rgba(1, 0, 1)),
      color("1:4", "primary/hover", rgba(0.8, 0, 0), rgba(0.8, 0, 0.5), rgba(0.8, 0, 1)),
      color("1:5", "Blue/100", rgba(0, 0.5, 0), rgba(0, 0.5, 0.5), rgba(0, 0.5, 1)),
      color("1:6", "blue-100", rgba(0, 0.6, 0), rgba(0, 0.6, 0.5), rgba(0, 0.6, 1)),
      color("1:7", "link", alias("VariableID:1:6"), alias("VariableID:1:6"), alias("VariableID:1:6")),
      gap("1:9", "spacing/space-1-5", 6),
      gap("1:10", "spacing/space-15", 60),
      gap("1:11", "spacing/1_5", 8),
      color("1:12", "배경", alias("VariableID:abc/9:2"), rgba(0, 0, 0), rgba(0, 0, 0))
    ],
    // Variables of another file: found by id only, never listed.
    libraryCollections: [{ id: library, name: "Library", defaultModeId: "9:0", modes: [{ name: "Mode 1", modeId: "9:0" }] }],
    libraryVariables: [variable("abc/9:2", "white", library, "COLOR", { "9:0": rgba(1, 1, 1) }, ["ALL_SCOPES"], true)],
    textStyles: [{
      type: "TEXT", name: "Body", description: "", fontName: { family: "Inter", style: "Semi Bold" }, fontSize: 16,
      lineHeight: { unit: "PIXELS", value: 24 }, letterSpacing: { unit: "PERCENT", value: 0 }, textCase: "ORIGINAL", boundVariables: {}
    }],
    effectStyles: [{
      type: "EFFECT", name: "Card", description: "",
      effects: [{ type: "DROP_SHADOW", visible: true, color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 4 }, radius: 8, spread: 0, blendMode: "NORMAL", showShadowBehindNode: false, boundVariables: {} }]
    }],
    paintStyles: [
      { type: "PAINT", name: "Brand", description: "", paints: [{ type: "SOLID", visible: true, opacity: 1, blendMode: "NORMAL", color: { r: 0, g: 1, b: 0 }, boundVariables: {} }] },
      { type: "PAINT", name: "Sunset", description: "", paints: [{ type: "GRADIENT_LINEAR", visible: true, opacity: 1, blendMode: "NORMAL", gradientStops: [], gradientTransform: [[1, 0, 0], [0, 1, 0]] }] }
    ],
    pages: [
      { name: "Screens", children: [
        node("FRAME", "Home", { itemSpacing: alias("VariableID:1:9") }, [node("GROUP", "Row", {}, [text("Title", "1:3"), text("Link", "1:7")])]),
        node("FRAME", "설정/Settings", {}, [text("Title", "1:3")]),
        text("Loose text", "1:3"),
        node("COMPONENT_SET", "Button", {}, [
          node("COMPONENT", "State=Default", {}, [text("Label", "1:3")], { variantProperties: { State: "Default" } }),
          node("COMPONENT", "State=Hover", {}, [text("Label", "1:4")], { variantProperties: { State: "Hover" } })
        ], { componentPropertyDefinitions: { State: { type: "VARIANT", defaultValue: "Default", variantOptions: ["Default", "Hover"] } } }),
        node("COMPONENT", "Icon", { fills: [alias("VariableID:1:7")] }, [], { componentPropertyDefinitions: {}, variantProperties: null })
      ] },
      { name: "Empty", children: [] }
    ]
  };
}
