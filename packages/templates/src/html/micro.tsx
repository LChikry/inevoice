import type { CSSProperties, ReactNode } from "react";
import { color, font } from "../tokens";

/** Uppercase letter-spaced micro-label (BILL TO, PAYMENT INFO, …). */
export function Micro({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div
      style={{
        fontSize: `${font.size.micro}pt`,
        letterSpacing: `${font.letterSpacing.micro}pt`,
        textTransform: "uppercase",
        color: color.muted,
        fontWeight: 600,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export const hairline = `0.5pt solid ${color.hairline}`;
