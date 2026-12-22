"use client";

import NextLink from "next/link";
import {
  createContext,
  useContext,
  type ComponentProps,
  type ReactNode,
} from "react";

const EmbeddedContext = createContext(false);

export function DemoNavigation({
  embedded,
  children,
}: {
  embedded: boolean;
  children: ReactNode;
}) {
  return (
    <EmbeddedContext.Provider value={embedded}>
      {children}
    </EmbeddedContext.Provider>
  );
}

/** Update the outer role and guide together, avoiding nested handset frames. */
export function DemoLink(props: ComponentProps<typeof NextLink>) {
  const embedded = useContext(EmbeddedContext);
  return <NextLink {...props} target={embedded ? "_top" : props.target} />;
}
