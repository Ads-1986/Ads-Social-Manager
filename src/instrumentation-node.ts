import { loadEnv } from "./core/env";

if (process.env.NODE_ENV === "production") {
  try {
    loadEnv();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
