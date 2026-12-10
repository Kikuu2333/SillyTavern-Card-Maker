import { useEffect, useRef, useState } from "react";
import { loadWorkspace, updateWorkspace } from "../../storage/workspace";
import { newSimulation, readSimulation, simulationTargetKey, type SimulationSelection, type SimulationStore, type SimulationThread } from "./simulation";

export function useSimulation() {
  const [store, setStore] = useState<SimulationStore>();
  const [error, setError] = useState("");
  const latest = useRef<SimulationStore | undefined>(undefined);

  useEffect(() => {
    let active = true;
    void loadWorkspace().then((workspace) => {
      if (!active) return;
      latest.current = readSimulation(workspace.simulation);
      setStore(latest.current);
    });
    return () => { active = false; };
  }, []);

  function commit(next: SimulationStore) {
    latest.current = next;
    setStore(next);
    setError("");
    void updateWorkspace({ simulation: next }, (reason) => setError("模拟记录保存失败：" + String(reason)));
  }

  function patchThread(id: string, change: (thread: SimulationThread) => SimulationThread) {
    const current = latest.current;
    if (!current || !current.threads.some((thread) => thread.id === id)) return;
    commit({ ...current, threads: current.threads.map((thread) => thread.id === id ? change(thread) : thread) });
  }

  function start(seed?: Partial<SimulationSelection>) {
    const current = latest.current;
    if (!current) return;
    const active = current.threads.find(({ id }) => id === current.activeId);
    if (seed && active && !active.turns.length) {
      patchThread(active.id, ({ selection, ...thread }) => {
        const queue = [...selection.queue, ...seed.queue ?? []];
        return { ...thread, selection: {
          ...selection, resources: [...new Set([...selection.resources, ...seed.resources ?? []])],
          queue: [...new Map(queue.map((target) => [simulationTargetKey(target), target])).values()],
        } };
      });
    } else {
      const thread = newSimulation(seed ? { profileId: active?.selection.profileId, model: active?.selection.model, ...seed } :
        active?.selection);
      commit({ activeId: thread.id, threads: [thread, ...current.threads] });
    }
  }

  const active = store?.threads.find(({ id }) => id === store.activeId);
  return {
    store, active, error, start, patchThread,
    select(id: string) {
      const current = latest.current;
      if (current?.threads.some((thread) => thread.id === id)) commit({ ...current, activeId: id });
    },
    remove(id: string) {
      const current = latest.current;
      if (!current) return;
      const threads = current.threads.filter((thread) => thread.id !== id);
      if (!threads.length) threads.push(newSimulation());
      commit({ threads, activeId: id === current.activeId ? threads[0].id : current.activeId });
    },
  };
}
