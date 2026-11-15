import type { AppConfig } from "./types";

export function resolveTutorEnabled(value: string | boolean | undefined) {
  return value === true || value === "true";
}

export function resolveAppConfig(env: { VITE_TUTOR_ENABLED?: string | boolean }): AppConfig {
  return {
    tutorEnabled: resolveTutorEnabled(env.VITE_TUTOR_ENABLED),
  };
}

export const APP_CONFIG: AppConfig = resolveAppConfig({
  VITE_TUTOR_ENABLED: import.meta.env.VITE_TUTOR_ENABLED,
});

export function isTutorEnabled() {
  return APP_CONFIG.tutorEnabled;
}
