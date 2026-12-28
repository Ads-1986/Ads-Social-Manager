/** Accesso (email e password) e server OAuth 2.1 per il connettore MCP. */
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { jwt } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { schema } from "./db";
import { services, type Services } from "./services";
import { MIN_PASSWORD } from "./users";

export const mcpResource = (appUrl: string) => `${appUrl}/api/mcp`;
export const authIssuer = (appUrl: string) => `${appUrl}/api/auth`;

export function createAuth({ env, db }: Pick<Services, "env" | "db">) {
  return betterAuth({
    appName: "Ads Social Manager",
    baseURL: env.appUrl,
    basePath: "/api/auth",
    secret: env.authSecret,
    telemetry: { enabled: false },
    database: drizzleAdapter(db, { provider: "pg", schema }),
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: MIN_PASSWORD },
    user: {
      additionalFields: {
        role: { type: "string", required: true, defaultValue: "member", input: false },
        disabled: { type: "boolean", required: true, defaultValue: false, input: false },
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const [row] = await db.select({ disabled: schema.user.disabled }).from(schema.user)
              .where(eq(schema.user.id, session.userId));
            if (!row || row.disabled) throw new APIError("FORBIDDEN", { message: "Utente non attivo." });
          },
        },
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 200,
      customRules: { "/sign-in/email": { window: 60, max: 8 } },
    },
    advanced: {
      ipAddress: {
        ...(env.ipHeader ? { ipAddressHeaders: [env.ipHeader] } : {}),
        ...(env.trustedProxies.length ? { trustedProxies: env.trustedProxies } : {}),
      },
    },
    // Il token di sessione in forma JWT non serve: restano solo quelli OAuth.
    disabledPaths: ["/token"],
    plugins: [
      jwt(),
      mcp({
        loginPage: "/accedi",
        consentPage: "/consenso",
        resource: mcpResource(env.appUrl),
        // Registrazione dinamica: richiesta dai connettori personalizzati. Il consenso resta obbligatorio.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        // Claude web usa un redirect https; i client installati (es. Claude Code) uno su localhost.
        clientRegistrationDefaultApplicationType: "infer",
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

const holder = globalThis as { __asmAuth?: Auth };
export const getAuth = (): Auth => (holder.__asmAuth ??= createAuth(services()));
