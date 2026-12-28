import { simulatedPublisher } from "./simulated";
import { telegramPublisher } from "./telegram";
import type { Publisher } from "./types";

export * from "./types";

export type Publishers = { simulated: Publisher; telegram: Publisher };

export const defaultPublishers = (): Publishers => ({ simulated: simulatedPublisher, telegram: telegramPublisher() });
