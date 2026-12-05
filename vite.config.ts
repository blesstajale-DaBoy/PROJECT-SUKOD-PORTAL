import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

function readGitSafe(cmd: string): string {
  try {
    return execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf-8')
      .trim();
  } catch {
    return '';
  }
}

function resolveDeployMeta() {
  const isVercel = Boolean(process.env.VERCEL);
  const isCloudRun = Boolean(process.env.K_SERVICE);
  const hosting = isVercel
    ? 'Vercel'
    : isCloudRun
    ? 'Google Cloud Run'
    : 'Google AI Studio';

  const rawEnv =
    process.env.VERCEL_ENV ||
    (process.env.NODE_ENV === 'production' ? 'production' : 'development');
  const environment =
    rawEnv.charAt(0).toUpperCase() + rawEnv.slice(1).toLowerCase();

  const branch =
    process.env.VERCEL_GIT_COMMIT_REF ||
    process.env.BRANCH_NAME ||
    process.env.GITHUB_REF_NAME ||
    readGitSafe('git rev-parse --abbrev-ref HEAD') ||
    'main';

  const fullSha =
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.COMMIT_SHA ||
    process.env.GITHUB_SHA ||
    readGitSafe('git rev-parse --short HEAD') ||
    '';

  const commitSha = fullSha ? fullSha.slice(0, 7) : 'local-preview';

  return {
    appName: 'PROJECT SUKOD',
    hosting,
    environment,
    branch,
    commitSha,
    builtAt: new Date().toISOString(),
  };
}

export default defineConfig(() => {
  const deployMeta = resolveDeployMeta();
  return {
    define: {
      __SUKOD_DEPLOY_META__: JSON.stringify(deployMeta),
    },
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
