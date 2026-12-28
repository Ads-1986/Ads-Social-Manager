import { runMigrations } from "../core/db/migrate";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL mancante.");
  process.exit(1);
}
runMigrations(url).then(
  () => console.log("Migrazioni applicate."),
  (error) => {
    console.error("Migrazione fallita:", error.message);
    process.exit(1);
  },
);
