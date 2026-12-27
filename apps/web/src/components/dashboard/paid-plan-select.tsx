import type { ComponentProps } from "react";
import css from "./paid-plan-select.module.css";

export function PaidSelect({ className, ...props }: ComponentProps<"select">) {
  return <select {...props} className={className ? `${css.select} ${className}` : css.select} />;
}
