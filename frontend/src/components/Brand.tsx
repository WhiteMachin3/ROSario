import mark from "../mark.svg";

export function Brand({ compact = false, large = false }: { compact?: boolean; large?: boolean }) {
  const size = large ? 42 : 32;
  return (
    <span className="inline-flex shrink-0 items-center gap-2.5">
      <img src={mark} width={size} height={size} alt={compact ? "ROSario" : ""} />
      {!compact && (
        <span className={`font-bold tracking-tight text-brand-50 ${large ? "text-3xl" : "text-[22px]"}`}>
          ROSario
        </span>
      )}
    </span>
  );
}
