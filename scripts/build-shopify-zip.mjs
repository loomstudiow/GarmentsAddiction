import fs from 'fs';
import path from 'path';
import { execFileSync, execSync } from 'child_process';
import JavaScriptObfuscator from 'javascript-obfuscator';

const rootDir = process.cwd();
const outDir = path.join(rootDir, 'dist-shopify');
const zipPath = path.join(rootDir, 'garmentsaddiction-shopify.zip');

if (fs.existsSync(outDir)) {
  fs.rmSync(outDir, { recursive: true, force: true });
}
if (fs.existsSync(zipPath)) {
  fs.rmSync(zipPath, { force: true });
}

console.log('[Shopify Build] Step 1/3: Building minified Vite production bundle with relative base (./)...');
const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
execSync(`${npxCmd} vite build --mode shopify --outDir dist-shopify`, {
  cwd: rootDir,
  stdio: 'inherit'
});

console.log('[Shopify Build] Step 2/3: Obfuscating built JavaScript modules...');
const assetsDir = path.join(outDir, 'assets');
const obfuscationOptions = {
  compact: true,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  debugProtection: false,
  disableConsoleOutput: false,
  identifierNamesGenerator: 'hexadecimal',
  log: false,
  numbersToExpressions: true,
  renameGlobals: false,
  selfDefending: false,
  simplify: true,
  splitStrings: true,
  splitStringsChunkLength: 12,
  stringArray: true,
  stringArrayCallsTransform: true,
  stringArrayEncoding: ['base64'],
  stringArrayIndexShift: true,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayWrappersCount: 1,
  stringArrayWrappersType: 'variable',
  stringArrayThreshold: 0.75,
  transformObjectKeys: false,
  unicodeEscapeSequence: false
};

if (fs.existsSync(assetsDir)) {
  const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  for (const file of jsFiles) {
    const filePath = path.join(assetsDir, file);
    const code = fs.readFileSync(filePath, 'utf8');
    const result = JavaScriptObfuscator.obfuscate(code, obfuscationOptions);
    const obfuscated = result.getObfuscatedCode();
    fs.writeFileSync(filePath, obfuscated, 'utf8');
    const kbBefore = (Buffer.byteLength(code, 'utf8') / 1024).toFixed(1);
    const kbAfter = (Buffer.byteLength(obfuscated, 'utf8') / 1024).toFixed(1);
    console.log(`  - Obfuscated assets/${file}: ${kbBefore} KB -> ${kbAfter} KB`);
  }
}

// Add Shopify integration README inside the zip root
const guideText = `GarmentsAddiction 3D Studio - Shopify Obfuscated Bundle
=======================================================

This package contains the minified + obfuscated production build using
relative asset paths (./) so it runs on Shopify App Hosting, Shopify App Proxy,
or any static HTTPS host/CDN embedded inside your Shopify store.

Included files:
- index.html             App entry point
- assets/                Minified & obfuscated JS + CSS bundles
- models/                3D garment meshes, lighting HDR, and fabric maps
- garments/              Product studio thumbnails
- draco/                 WebAssembly 3D mesh decoder
- sw.js, manifest.webmanifest

Quick Shopify Setup Options:
1. Shopify Custom App / App Proxy (Recommended):
   - Deploy all files from this ZIP to your Shopify App host / CDN
     (Cloudflare Pages, Vercel, Netlify, or Shopify-hosted static directory).
   - Point a Shopify App Proxy (e.g. /apps/3d-studio) or embed the hosted
     HTTPS URL inside a Shopify Custom Liquid section via <iframe>:
     <iframe src="https://your-studio-host.example/" style="width:100%;height:90vh;border:0;" allow="fullscreen"></iframe>

2. Keep directory structure intact:
   - Keep models/, garments/, draco/, and assets/ at the same level as index.html.
`;
fs.writeFileSync(path.join(outDir, 'SHOPIFY_INSTALL_GUIDE.txt'), guideText, 'utf8');

console.log('[Shopify Build] Step 3/3: Creating garmentsaddiction-shopify.zip...');
if (process.platform === 'win32') {
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path '${outDir}\\*' -DestinationPath '${zipPath}' -CompressionLevel Optimal -Force`
    ],
    { stdio: 'inherit' }
  );
} else {
  execSync(`zip -r "${zipPath}" .`, { cwd: outDir, stdio: 'inherit' });
}

const zipStats = fs.statSync(zipPath);
console.log(`[Shopify Build] Ready: ${zipPath} (${(zipStats.size / (1024 * 1024)).toFixed(2)} MB)`);
