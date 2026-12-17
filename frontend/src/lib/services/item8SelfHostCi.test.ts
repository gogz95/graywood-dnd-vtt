import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '../../../..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(repoRoot, relPath), 'utf-8');
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
}

describe('Roadmap Item 8: Self-Hosting, CI Hardening & Non-Theatre Tests', () => {
  it('1. Dockerfile & docker-compose.yml define multi-stage headless build, /data volume & /api/health', () => {
    const dockerfile = readRepoFile('Dockerfile');
    expect(dockerfile).toContain('graywood_server');
    expect(dockerfile).toContain('VOLUME ["/data"]');
    expect(dockerfile).toContain('EXPOSE 4242');
    expect(dockerfile).toContain('http://127.0.0.1:4242/api/health');

    const compose = readRepoFile('docker-compose.yml');
    expect(compose).toContain('graywood_data:/data');
    expect(compose).toContain('GRAYWOOD_DB_PATH: /data/campaign.db');
    expect(compose).toContain('./deploy/nginx/graywood.conf:/etc/nginx/conf.d/default.conf:ro');
    expect(compose).toContain('condition: service_healthy');
  });

  it('2. deploy/nginx/graywood.conf configures WebSocket upgrade headers for /ws and /ws/companion', () => {
    const nginxConf = readRepoFile('deploy/nginx/graywood.conf');
    expect(nginxConf).toContain('location ~ ^/ws(/companion)?$');
    expect(nginxConf).toContain('proxy_http_version 1.1;');
    expect(nginxConf).toContain('proxy_set_header Upgrade $http_upgrade;');
    expect(nginxConf).toContain('proxy_set_header Connection $connection_upgrade;');
    expect(nginxConf).toContain('server graywood-vtt:4242;');
  });

  it('3. GitHub CI runs tsc, Vitest, Rust fmt/check/clippy/test, and Playwright test:e2e:ci', () => {
    const pkg = JSON.parse(readRepoFile('package.json')) as { scripts: Record<string, string> };
    expect(pkg.scripts.typecheck).toContain('tsc -p frontend/tsconfig.json --noEmit');
    expect(pkg.scripts['test:unit']).toBe('npm --prefix frontend test');
    expect(pkg.scripts['test:e2e:ci']).toBeTruthy();

    const ciYml = readRepoFile('.github/workflows/ci.yml');
    expect(ciYml).toContain('npx --prefix frontend tsc -p frontend/tsconfig.json --noEmit');
    expect(ciYml).toContain('npm --prefix frontend test');
    expect(ciYml).toContain('cargo check --manifest-path src-tauri/Cargo.toml --all-targets');
    expect(ciYml).toContain('cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings');
    expect(ciYml).toContain('npm run test:e2e:ci');
  });

  it('4. Every Playwright spec in test:e2e:ci has zero force:true hacks and zero .catch(() => ...) swallows', () => {
    const pkg = JSON.parse(readRepoFile('package.json')) as { scripts: Record<string, string> };
    const e2eCmd = pkg.scripts['test:e2e:ci'];
    const specMatches = e2eCmd.match(/tests\/[A-Za-z0-9_.-]+\.spec\.ts/g) ?? [];
    expect(specMatches.length).toBeGreaterThanOrEqual(8);

    for (const relSpec of specMatches) {
      const code = stripComments(readRepoFile(relSpec));
      expect(code, `${relSpec} must not use force: true`).not.toMatch(/force:\s*true/);
      expect(
        code,
        `${relSpec} must not swallow errors with .catch(() => ...)`
      ).not.toMatch(/\.catch\(\s*\(\)\s*=>\s*(\{\s*\}|false|null|undefined)\s*\)/);
    }
  });
});
