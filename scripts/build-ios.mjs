import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const mode = process.argv[2];
if (mode !== 'ipa' && mode !== 'simulator') throw new Error('用法：pnpm ios:ipa 或 pnpm ios:simulator');

const output = join(root, 'release/ios');
const staging = mkdtempSync(join(tmpdir(), 'machun-ios-build-'));
const projectDirectory = join(staging, 'ios');
const derivedData = join(staging, 'DerivedData');
const product = 'MACHUN1-CN';
const exportOptions = mode === 'ipa' && process.env.MACHUN_IOS_EXPORT_OPTIONS;
const team = process.env.MACHUN_IOS_DEVELOPMENT_TEAM;
const run = (command, args, cwd = root) => execFileSync(command, args, { cwd, stdio: 'inherit' });

try {
  run('pnpm', ['build']);
  cpSync(join(root, 'ios'), projectDirectory, { recursive: true, filter: path => !['www', '.DS_Store', 'xcuserdata'].includes(basename(path)) });
  cpSync(join(root, 'dist'), join(projectDirectory, 'www'), { recursive: true });
  mkdirSync(output, { recursive: true });

  const simulator = mode === 'simulator';
  const sdk = simulator ? 'iphonesimulator' : 'iphoneos';
  const buildArgs = ['-project', join(projectDirectory, `${product}.xcodeproj`), '-scheme', product,
    '-configuration', 'Release', '-sdk', sdk, '-destination', simulator ? 'generic/platform=iOS Simulator' : 'generic/platform=iOS',
    '-derivedDataPath', derivedData];

  if (exportOptions) {
    const archive = join(staging, `${product}.xcarchive`);
    const exported = join(staging, 'Export');
    if (team) buildArgs.push(`DEVELOPMENT_TEAM=${team}`);
    run('xcodebuild', [...buildArgs, '-archivePath', archive, 'archive']);
    run('xcodebuild', ['-exportArchive', '-archivePath', archive, '-exportPath', exported, '-exportOptionsPlist', resolve(exportOptions)]);
    const packages = readdirSync(exported).filter(filename => filename.endsWith('.ipa'));
    if (packages.length !== 1) throw new Error('Xcode 未生成唯一的签名 IPA。');
    const signed = join(output, `${product}.ipa`);
    cpSync(join(exported, packages[0]), signed);
    console.log(`已生成签名 IPA ${signed}`);
  } else {
    run('xcodebuild', [...buildArgs, 'CODE_SIGNING_ALLOWED=NO', 'build']);
    const app = join(derivedData, `Build/Products/Release-${sdk}/${product}.app`);
    if (simulator) {
      const simulatorApp = join(output, `${product}-simulator.app`);
      rmSync(simulatorApp, { force: true, recursive: true });
      run('ditto', [app, simulatorApp]);
      console.log(`已生成模拟器应用 ${simulatorApp}`);
    } else {
      const payload = join(staging, 'Payload');
      mkdirSync(payload);
      run('ditto', [app, join(payload, `${product}.app`)]);
      const unsigned = join(output, `${product}-unsigned.ipa`);
      const archive = join(staging, `${product}.ipa`);
      run('ditto', ['-c', '-k', '--norsrc', '--keepParent', payload, archive]);
      cpSync(archive, unsigned);
      console.log(`已生成未签名 IPA ${unsigned}`);
    }
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}
