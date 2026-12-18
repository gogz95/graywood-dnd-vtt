import { defineConfig } from '@playwright/test';

const CI_NON_THEATRE_SPECS = [
  'e2e_p0_batch1.spec.ts',
  'e2e_p0_batch2.spec.ts',
  'e2e_wizard_step2_scaffolding.spec.ts',
  'e2e_ws_companion_sync.spec.ts',
  'e2e_item3_persistence_compendium_importer.spec.ts',
  'e2e_item4_pdf_ingestion.spec.ts',
  'e2e_item5_reference_upgrades.spec.ts',
  'e2e_item6_modals_sanitization.spec.ts',
  'e2e_input_security.spec.ts',
  'e2e_combat_tracker.spec.ts',
  'e2e_dual_process_smoke.spec.ts',
];

export default defineConfig({
  testDir: './tests',
  tsconfig: './tsconfig.e2e.json',
  timeout: 120000,
  use: {
    baseURL: process.env.VTT_URL || 'http://localhost:5173',
    headless: true,
  },
  projects: [
    {
      name: 'ci',
      testMatch: CI_NON_THEATRE_SPECS,
    },
    {
      name: 'legacy-quarantine',
      testIgnore: CI_NON_THEATRE_SPECS,
    },
  ],
  webServer: process.env.GRAYWOOD_LIVE_SERVER_URL
    ? undefined
    : {
        command: 'npm --prefix frontend run dev',
        port: 5173,
        reuseExistingServer: true,
        timeout: 120000,
      },
});
