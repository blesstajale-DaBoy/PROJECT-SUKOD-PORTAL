/// <reference types="vite/client" />

interface SukodDeployMeta {
  appName: string;
  hosting: string;
  environment: string;
  branch: string;
  commitSha: string;
  builtAt: string;
}

declare const __SUKOD_DEPLOY_META__: SukodDeployMeta;
