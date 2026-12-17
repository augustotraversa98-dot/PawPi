// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import MonthYearPicker from "./MonthYearPicker";

const t = { jumpTo: "Ir a una fecha", previous: "Anterior", next: "Siguiente" };

describe("MonthYearPicker", () => {
  it("goes year, month, then the day to jump to", () => {
    const onJump = vi.fn();
    render(<MonthYearPicker anchor={new Date(2026, 11, 17)} lang="es" t={t} onJump={onJump} />);
    fireEvent.click(screen.getByRole("button", { name: "Ir a una fecha" }));
    fireEvent.click(screen.getByRole("button", { name: "2027" }));
    fireEvent.click(screen.getByRole("button", { name: "Mar" }));
    expect(onJump).not.toHaveBeenCalled();
    // March 2027 starts on a Monday and has 31 days
    expect(screen.getByRole("button", { name: /31 de marzo de 2027/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /15 de marzo de 2027/ }));
    expect(onJump).toHaveBeenCalledWith(2027, 2, 15);
    expect(screen.queryByRole("button", { name: /15 de marzo/ })).toBeNull();
  });

  it("steps across the year from the day grid", () => {
    const onJump = vi.fn();
    render(<MonthYearPicker anchor={new Date(2026, 11, 17)} lang="en" t={t} onJump={onJump} />);
    fireEvent.click(screen.getByRole("button", { name: "Ir a una fecha" }));
    fireEvent.click(screen.getByRole("button", { name: "2026" }));
    fireEvent.click(screen.getByRole("button", { name: "Dec" }));
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    fireEvent.click(screen.getByRole("button", { name: /January 2, 2027/ }));
    expect(onJump).toHaveBeenCalledWith(2027, 0, 2);
  });
});
