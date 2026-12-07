#!/usr/bin/env node
// Native installer acceptance. Reports are emitted only after installed bytes boot.
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const pkg = JSON.parse(readFileSync(join(root, "desktop/apps/desktop/package.json")));
const require = createRequire(join(root, "desktop/apps/desktop/package.json"));
const { extractFile } = require("@electron/asar");
const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const platform = process.platform;
assert.ok((platform === "darwin" && process.arch === "arm64") || (platform === "win32" && process.arch === "x64"), "native macOS arm64 / Windows x64 required");
const version = pkg.version;
const filename = `BoxAI-Desktop-${version}-${platform === "darwin" ? "macos-arm64.dmg" : "windows-x64-setup.exe"}`;
const artifact = join(root, "desktop/apps/desktop/release", filename);
const stage = join(root, "desktop/release", version);
const scratch = mkdtempSync(join(tmpdir(), "boxai-native-"));
const install = join(scratch, "installed");
const digest = createHash("sha256").update(readFileSync(artifact)).digest("hex");
// The session-list probe only seeds an unconfigured direct child of tmpdir.
const profile = mkdtempSync(join(tmpdir(), "pi-desktop-boot-"));
let signed = false;
let zipSha256;
let macVerification;
let mounted = false;
try {
  let executable;
  if (platform === "darwin") {
    const mount = join(scratch, "volume");
    mkdirSync(mount);
    execFileSync("hdiutil", ["attach", artifact, "-nobrowse", "-readonly", "-mountpoint", mount]);
    mounted = true;
    execFileSync("ditto", [join(mount, "BoxAI Desktop.app"), join(install, "BoxAI Desktop.app")]);
    const contents = join(install, "BoxAI Desktop.app/Contents");
    const plist = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", join(contents, "Info.plist")], { encoding: "utf8" }));
    assert.equal(plist.CFBundleIdentifier, "com.youbox.desktop");
    assert.equal(plist.CFBundleShortVersionString, version);
    executable = join(contents, "MacOS", plist.CFBundleExecutable);
    assert.equal(execFileSync("lipo", ["-archs", executable], { encoding: "utf8" }).trim(), "arm64");
    assert.ok(existsSync(join(contents, "Resources/bin/pi-desktop-host-core")));
    const bundle = join(install, "BoxAI Desktop.app");
    // Ad-hoc builds must seal the entire bundle too. A linker signature alone
    // can boot locally yet fail as damaged after a quarantined browser download.
    assert.ok(existsSync(join(contents, "_CodeSignature/CodeResources")), "Bundle resource seal missing");
    execFileSync("codesign", ["--verify", "--deep", "--strict", bundle]);
    execFileSync("codesign", ["--verify", "-R=identifier \"com.youbox.desktop\"", bundle]);
    const assessment = spawnSync("spctl", ["--assess", "--type", "execute", "--verbose=2", bundle], { encoding: "utf8" });
    if (assessment.error) throw assessment.error;
    assert.equal(assessment.signal, null, "Gatekeeper assessment interrupted");
    assert.ok([0, 3].includes(assessment.status), "Gatekeeper assessment failed rather than accepted/rejected");
    macVerification = {
      codesignStrict: true,
      spctl: { status: assessment.status, stdout: assessment.stdout, stderr: assessment.stderr },
    };
    if (process.env.BOXAI_MAC_SIGN === "1") {
      // codesign writes identity to stderr; verify the designated requirement directly.
      execFileSync("codesign", ["--verify", "-R=anchor apple generic and certificate leaf[subject.OU] = \"9UUWCMKMDH\"", bundle]);
      assert.equal(assessment.status, 0, "Signed release must pass Gatekeeper");
      execFileSync("xcrun", ["stapler", "validate", bundle]);
      execFileSync("codesign", ["--verify", "--strict", artifact]);
      execFileSync("codesign", ["--verify", "-R=anchor apple generic and certificate leaf[subject.OU] = \"9UUWCMKMDH\"", artifact]);
      execFileSync("xcrun", ["stapler", "validate", artifact]);
      const dmgAssessment = spawnSync("spctl", ["--assess", "--type", "open", "--context", "context:primary-signature", "--verbose=2", artifact], { encoding: "utf8" });
      if (dmgAssessment.error) throw dmgAssessment.error;
      assert.equal(dmgAssessment.signal, null, "DMG Gatekeeper assessment interrupted");
      assert.equal(dmgAssessment.status, 0, "Signed DMG must pass Gatekeeper");
      macVerification.dmg = {
        codesignStrict: true,
        teamId: "9UUWCMKMDH",
        stapled: true,
        spctl: { status: dmgAssessment.status, stdout: dmgAssessment.stdout, stderr: dmgAssessment.stderr },
      };
      const zip = artifact.replace(/\.dmg$/, ".zip");
      const unpacked = join(scratch, "zip");
      execFileSync("ditto", ["-x", "-k", zip, unpacked]);
      const zipContents = join(unpacked, "BoxAI Desktop.app/Contents");
      for (const relative of ["Resources/app.asar", `MacOS/${plist.CFBundleExecutable}`]) {
        assert.deepEqual(readFileSync(join(zipContents, relative)), readFileSync(join(contents, relative)), "ZIP and DMG payloads differ");
      }
      execFileSync("codesign", ["--verify", "--deep", "--strict", join(unpacked, "BoxAI Desktop.app")]);
      execFileSync("xcrun", ["stapler", "validate", join(unpacked, "BoxAI Desktop.app")]);
      zipSha256 = createHash("sha256").update(readFileSync(zip)).digest("hex");
      signed = true;
    }
  } else {
    // NSIS /D must be the final argument. Install into an isolated directory.
    await new Promise((resolve, reject) => {
      const child = spawn(artifact, ["/S", `/D=${install}`], { stdio: "inherit" });
      child.once("error", reject);
      child.once("exit", code => code === 0 ? resolve() : reject(new Error(`NSIS exit ${code}`)));
    });
    executable = join(install, "BoxAI Desktop.exe");
    const pe = readFileSync(executable);
    assert.equal(pe.readUInt16LE(pe.readUInt32LE(0x3c) + 4), 0x8664, "PE must be x64");
    assert.ok(existsSync(join(install, "resources/bin/pi-desktop-host-core.exe")));
  }
  const resources = platform === "darwin" ? join(install, "BoxAI Desktop.app/Contents/Resources") : join(install, "resources");
  const installedMetadata = JSON.parse(extractFile(join(resources, "app.asar"), "package.json").toString());
  assert.equal(installedMetadata.boxaiBuildCommit, commit, "Stale installer: rebuild from this commit before staging");
  assert.equal(installedMetadata.version, version);
  assert.equal(installedMetadata.boxaiMacSigned === true, signed, "Signing lane differs from installed metadata");
  const updateConfig = readFileSync(join(resources, "app-update.yml"), "utf8");
  assert.match(updateConfig, /provider: generic/);
  assert.match(updateConfig, /url: https:\/\/dl\.you-box\.com\/desktop\//);
  const env = { ...process.env, PI_DESKTOP_DATA_DIR: profile, PI_DESKTOP_BOOT_PROBE: "1", ELECTRON_RENDERER_URL: "" };
  delete env.ELECTRON_RUN_AS_NODE;
  const probe = await new Promise((resolve, reject) => {
    const child = spawn(executable, [], { env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const timeout = setTimeout(() => { child.kill(); reject(new Error("Installed application boot probe timed out")); }, 120_000);
    child.stdout.on("data", chunk => { output += chunk; });
    child.stderr.on("data", chunk => { output += chunk; });
    child.once("error", error => { clearTimeout(timeout); reject(error); });
    child.once("close", code => {
      clearTimeout(timeout);
      const line = output.split(/\r?\n/).find(line => line.startsWith("BOOT_PROBE "));
      if (code !== 0 || !line) return reject(new Error(`Installed boot failed (${code}); no successful BOOT_PROBE`));
      try { resolve(JSON.parse(line.slice(11))); } catch (error) { reject(error); }
    });
  });
  assert.equal(probe.ok, true, JSON.stringify(probe));
  assert.equal(probe.version, version);
  assert.equal(probe.appName, "BoxAI Desktop");
  assert.equal(probe.platform, platform);
  assert.equal(probe.account?.connected, false, "fresh install must not inherit an account");
  assert.equal(probe.providerCount, 0, "fresh install must not expose upstream providers");
  assert.equal(probe.loginGateVisible, true, "renderer must require BoxAI browser login");
  assert.equal(probe.ctrlRBlocked, true);
  mkdirSync(stage, { recursive: true });
  copyFileSync(artifact, join(stage, filename));
  if (existsSync(`${artifact}.blockmap`)) copyFileSync(`${artifact}.blockmap`, join(stage, `${filename}.blockmap`));
  if (signed) {
    const zip = artifact.replace(/\.dmg$/, ".zip");
    copyFileSync(zip, join(stage, filename.replace(/\.dmg$/, ".zip")));
    if (existsSync(`${zip}.blockmap`)) copyFileSync(`${zip}.blockmap`, join(stage, filename.replace(/\.dmg$/, ".zip.blockmap")));
  }
  const report = { schema: 1, version, platform, arch: process.arch, filename, sha256: digest,
    commit,
    signed, notarized: signed, zipSha256, macVerification, installed: true, boot: probe, checked_at: new Date().toISOString() };
  writeFileSync(join(stage, `${filename}.assertion.json`), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`NATIVE_OK ${filename} SHA256 ${digest}`);
} finally {
  try {
    if (mounted) execFileSync("hdiutil", ["detach", join(scratch, "volume")]);
  } catch (err) {
    console.error("cleanup warning (hdiutil detach):", err);
  }
  try {
    // Windows uninstall owns registry/shortcut cleanup, not just its directory.
    if (platform === "win32" && existsSync(join(install, "Uninstall BoxAI Desktop.exe"))) {
      execFileSync(join(install, "Uninstall BoxAI Desktop.exe"), ["/S", `_?=${install}`]);
    }
  } catch (err) {
    console.error("cleanup warning (Windows uninstall):", err);
  }
  rmSync(scratch, { recursive: true, force: true });
  rmSync(profile, { recursive: true, force: true });
}
