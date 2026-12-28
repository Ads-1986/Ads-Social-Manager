"use client";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { createAuthClient } from "better-auth/react";

// Il plugin riallega la richiesta OAuth firmata presente nell'indirizzo.
export const authClient = createAuthClient({ plugins: [oauthProviderClient()] });
