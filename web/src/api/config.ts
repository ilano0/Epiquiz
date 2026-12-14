import { useEffect, useState } from "react";
import { request } from "./client";

interface PublicConfig {
  publicUrl: string;
}

let cached: Promise<string> | null = null;

export function fetchPublicUrl(): Promise<string> {
  cached ??= request<PublicConfig>("/config")
    .then((config) => config.publicUrl || window.location.origin)
    .catch(() => {
      cached = null;
      return window.location.origin;
    });
  return cached;
}

export function usePublicUrl(): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchPublicUrl().then((value) => {
      if (!cancelled) setUrl(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return url;
}
