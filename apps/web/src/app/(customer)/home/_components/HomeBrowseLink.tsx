"use client";

import Link from "next/link";
import type { ComponentProps, MouseEvent } from "react";

type Props = ComponentProps<typeof Link>;

/** Same-screen browse changes use the browser URL and client cache directly. */
export function HomeBrowseLink({ href, onClick, ...props }: Props) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
    ) return;
    const target = event.currentTarget.getAttribute("target");
    if (target && target !== "_self") return;
    const url = new URL(String(href), window.location.href);
    if (url.origin !== window.location.origin || url.pathname !== "/home") return;
    event.preventDefault();
    window.history.pushState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }

  return <Link {...props} href={href} onClick={handleClick} prefetch={false} />;
}
