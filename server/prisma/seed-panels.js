/**
 * Seed the global Panel catalog.
 * Idempotent: upserts by key, never deletes or renames existing rows.
 *
 * Run: npm run seed:panels
 */
import prisma from '../src/config/db.js';

const PANELS = [
  { key: 'dashboard', name: 'Dashboard', sortOrder: 1 },
  { key: 'crm', name: 'CRM', sortOrder: 2 },
  { key: 'site', name: 'Site', sortOrder: 3 },
  { key: 'project', name: 'Project', sortOrder: 4 },
  { key: 'manufacturing_unit', name: 'Manufacturing Unit', sortOrder: 5 },
  { key: 'office', name: 'Office', sortOrder: 6 },
  { key: 'reports', name: 'Reports', sortOrder: 7 },
];

async function main() {
  for (const panel of PANELS) {
    await prisma.panel.upsert({
      where: { key: panel.key },
      update: { name: panel.name, sortOrder: panel.sortOrder },
      create: panel,
    });
    console.log(`panel ready: ${panel.key}`);
  }
  console.log(`Done. ${PANELS.length} panels ensured.`);
}

main()
  .catch((e) => {
    console.error('Seed failed:', e.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
