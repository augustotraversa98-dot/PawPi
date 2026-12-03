// Guards the Android native build (EAS build 1 failed here): React Native 0.81's C++ headers use C++20 `requires`
// clauses, so every library whose Android CMake compiles against them must build with C++20. react-native-mmkv 3.3.0
// set C++17 (upstream fixed it in 3.3.1 with the same one-line change), so patches/react-native-mmkv+3.3.0.patch
// raises it to 20. These checks read the installed node_modules, i.e. after `postinstall` (patch-package) has run.

const fs = require("node:fs");
const path = require("node:path");

const NODE_MODULES = path.resolve(__dirname, "../node_modules");

function androidCMakeFiles(pkgDir) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (["node_modules", "build", ".cxx", "example", "third-party"].includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "CMakeLists.txt") out.push(full);
    }
  };
  const android = path.join(pkgDir, "android");
  if (fs.existsSync(android)) walk(android);
  return out;
}

function installedPackages() {
  const dirs = [];
  for (const name of fs.readdirSync(NODE_MODULES)) {
    if (name.startsWith(".")) continue;
    const full = path.join(NODE_MODULES, name);
    if (name.startsWith("@")) {
      for (const sub of fs.readdirSync(full)) dirs.push(path.join(full, sub));
    } else dirs.push(full);
  }
  return dirs;
}

describe("Android C++ standard", () => {
  it("react-native-mmkv builds with C++20 (patched)", () => {
    const cmake = fs.readFileSync(path.join(NODE_MODULES, "react-native-mmkv/android/CMakeLists.txt"), "utf8");
    const std = Number(cmake.match(/^set\(CMAKE_CXX_STANDARD (\d+)\)/m)?.[1]);
    expect(std).toBeGreaterThanOrEqual(20);
  });

  it("no installed library forces a C++ standard below 20 on Android", () => {
    // Only top-level (unindented) settings count: react-native-gesture-handler keeps a C++17 branch for React Native
    // older than 0.73 inside an if/else, which never runs on 0.81.
    const offenders = [];
    for (const pkg of installedPackages()) {
      if (path.basename(pkg) === "react-native") continue; // React Native itself sets C++20 via its own flags
      for (const file of androidCMakeFiles(pkg)) {
        for (const m of fs.readFileSync(file, "utf8").matchAll(/^set\(CMAKE_CXX_STANDARD (\d+)\)/gm)) {
          if (Number(m[1]) < 20) offenders.push(`${path.relative(NODE_MODULES, file)}: C++${m[1]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
