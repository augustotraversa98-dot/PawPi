import ProductConsole from "./ProductConsole";

// /product — anonymous product analytics, on the admin console host (served to a confirmed admin session only,
// adminConsoleAuth.js).
export default function ProductPage() {
  return <ProductConsole />;
}
