import { createServices } from "../core/services";
import { createAdminInvite } from "../core/users";

const [command, email, ...name] = process.argv.slice(2);
if (command !== "create-admin" || !email) {
  console.error('Uso: npm run cli -- create-admin <email> "<Nome Cognome>"');
  process.exit(1);
}

const { env, db, handle } = createServices();
try {
  const { token, expiresAt } = await createAdminInvite(db, email, name.join(" ") || email.split("@")[0]!);
  console.log(`Apri questo indirizzo per impostare la password (valido fino al ${expiresAt.toLocaleDateString("it-IT")}):`);
  console.log(`${env.appUrl}/invito/${token}`);
} finally {
  await handle.close();
}
