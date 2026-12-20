import { createContext, useContext, type ReactNode } from "react";
import type { useAppUpdate } from "../../app/useAppUpdate";

type AppUpdateValue = ReturnType<typeof useAppUpdate>;

const AppUpdateContext = createContext<AppUpdateValue | null>(null);

export function AppUpdateProvider({
  value,
  children,
}: {
  value: AppUpdateValue;
  children: ReactNode;
}) {
  return (
    <AppUpdateContext.Provider value={value}>
      {children}
    </AppUpdateContext.Provider>
  );
}

export function useAppUpdateContext(): AppUpdateValue {
  const value = useContext(AppUpdateContext);
  if (!value) throw new Error("useAppUpdateContext outside AppUpdateProvider");
  return value;
}
