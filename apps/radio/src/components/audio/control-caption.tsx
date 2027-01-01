export function ControlCaption({ children }: { children: string }) {
  return (
    <span className="text-muted-foreground text-2xs font-mono tracking-wider uppercase">
      {children}
    </span>
  );
}
