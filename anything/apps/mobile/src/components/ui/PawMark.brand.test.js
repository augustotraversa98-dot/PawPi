// The paw drawings in PawMark.jsx must stay byte-identical to the approved brand kit files (never redrawn).
const fs = require("node:fs");
const path = require("node:path");
jest.mock("react-native-svg", () => ({ SvgXml: () => null }));
const { __BRAND_XML } = require("./PawMark");

const KIT = path.resolve(__dirname, "../../../../../../pawpi-brand-kit/logo");
const read = (f) => fs.readFileSync(path.join(KIT, f), "utf8").trim();

test("PawMark places pawpi-paws-currentcolor.svg verbatim", () => {
  expect(__BRAND_XML.mark.trim()).toBe(read("pawpi-paws-currentcolor.svg"));
});

test("PawAppIcon places pawpi-app-icon.svg verbatim", () => {
  expect(__BRAND_XML.appIcon.trim()).toBe(read("pawpi-app-icon.svg"));
});
