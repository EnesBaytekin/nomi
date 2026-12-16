import { formatKurus } from "@nomi/shared";

export function App() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-2 p-4">
      <h1 className="text-3xl font-semibold">nomi</h1>
      <p className="text-slate-500">Harcama takibi · {formatKurus(0)}</p>
    </main>
  );
}
