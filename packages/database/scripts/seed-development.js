import { getPrismaClient } from '../src/index.js';
import { getEnvironment } from '@festos/shared';

const environment = getEnvironment();
const target = new URL(environment.DATABASE_URL ?? '');
if (environment.NODE_ENV !== 'development' || !['localhost', '127.0.0.1', '::1'].includes(target.hostname) || target.pathname.slice(1) !== 'festos_dev') {
  throw new Error('Development venue seeding is restricted to the local festos_dev database.');
}

const prisma = getPrismaClient();
const rows = [
  { type: 'Classroom', layout: 'Small classroom · 5 × 8', capacity: 40, rowCount: 5, columnCount: 8, venues: [['C-101', 'Main Block']] },
  { type: 'Classroom', layout: 'Large classroom · 8 × 10', capacity: 80, rowCount: 8, columnCount: 10, venues: [['C-201', 'Main Block']] },
  { type: 'Computer lab', layout: 'Computer lab · 5 × 6', capacity: 30, rowCount: 5, columnCount: 6, venues: [['Lab-1', 'Academic Block']] },
  { type: 'Auditorium', layout: 'Auditorium · 10 × 20', capacity: 200, rowCount: 10, columnCount: 20, venues: [['Auditorium-1', 'Main Block']] },
  { type: 'Ground', layout: 'Ground · capacity only', capacity: 500, rowCount: null, columnCount: null, venues: [['Central Ground', 'Campus']] },
];

try {
  for (const sample of rows) {
    const venueType = await prisma.venueType.findUnique({ where: { name: sample.type } });
    if (!venueType) throw new Error(`Seed venue type '${sample.type}' is missing; apply migrations first.`);
    const layout = await prisma.venueLayout.upsert({
      where: { venueTypeId_name: { venueTypeId: venueType.id, name: sample.layout } },
      create: { venueTypeId: venueType.id, name: sample.layout, capacity: sample.capacity, rows: sample.rowCount, columns: sample.columnCount },
      update: {},
    });
    if (sample.rowCount != null && await prisma.layoutSeat.count({ where: { layoutId: layout.id } }) === 0) {
      const seats = [];
      for (let row = 1; row <= sample.rowCount; row += 1) for (let column = 1; column <= sample.columnCount; column += 1) seats.push({ layoutId: layout.id, label: `${String.fromCharCode(64 + row)}${column}`, rowNumber: row, columnNumber: column });
      await prisma.layoutSeat.createMany({ data: seats, skipDuplicates: true });
    }
    for (const [name, building] of sample.venues) {
      const existing = await prisma.venue.findUnique({ where: { building_name: { building, name } } });
      if (!existing) await prisma.venue.create({ data: { name, building, capacity: sample.capacity, venueTypeId: venueType.id, layoutId: layout.id } });
    }
  }
  console.log(`Seeded ${rows.length} optional local layouts and sample venues.`);
} finally { await prisma.$disconnect(); }
