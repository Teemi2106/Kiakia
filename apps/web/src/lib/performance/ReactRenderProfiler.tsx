"use client";

import { Profiler, type ProfilerOnRenderCallback, type ReactNode } from "react";

export interface ReactRenderProfileSample {
  id: string;
  phase: "mount" | "update" | "nested-update";
  actualDuration: number;
  baseDuration: number;
  startTime: number;
  commitTime: number;
}

declare global {
  interface Window {
    __kiakiaReactRenderProfiles?: ReactRenderProfileSample[];
  }
}

const profileEnabled = process.env.NEXT_PUBLIC_KIAKIA_REACT_PROFILE === "1";

const collectProfile: ProfilerOnRenderCallback = (
  id,
  phase,
  actualDuration,
  baseDuration,
  startTime,
  commitTime,
) => {
  if (typeof window === "undefined") return;
  const samples = window.__kiakiaReactRenderProfiles ??= [];
  samples.push({ id, phase, actualDuration, baseDuration, startTime, commitTime });
};

/** Adds production React Profiler samples only to the dedicated profiling build. */
export function ReactRenderProfiler({ id, children }: { id: string; children: ReactNode }) {
  return profileEnabled
    ? <Profiler id={id} onRender={collectProfile}>{children}</Profiler>
    : children;
}
