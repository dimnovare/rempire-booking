"use client";

/**
 * The page under a sheet stays put. Sheets open over one another (a visit,
 * and the window that changes it) and may go at the same moment, so they
 * are counted: the page moves again when the last of them is gone.
 */
import { useEffect } from "react";

let open = 0;

export function usePageLock() {
  useEffect(() => {
    if (open++ === 0) document.documentElement.style.overflow = "hidden";
    return () => {
      if (--open === 0) document.documentElement.style.overflow = "";
    };
  }, []);
}
