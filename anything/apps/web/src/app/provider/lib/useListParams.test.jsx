// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router";
import { useListParams, useListSearch } from "./useListParams";

function List() {
  const [v, set] = useListParams({ q: "", missing: "" });
  const [typed, setTyped] = useListSearch(v.q, set, 0);
  const navigate = useNavigate();
  const where = useLocation();
  return (
    <div>
      <p data-testid="where">{where.search}</p>
      <p data-testid="page">{v.page}</p>
      <input aria-label="search" value={typed} onChange={(e) => setTyped(e.target.value)} />
      <button type="button" onClick={() => set({ missing: v.missing ? "" : "1", page: 0 })}>missing</button>
      <button type="button" onClick={() => set({ page: v.page + 1 })}>next</button>
      <button type="button" onClick={() => navigate("/record")}>open</button>
    </div>
  );
}

function Record() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(-1)}>back</button>;
}

const app = (at = "/list") =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/list" element={<List />} />
        <Route path="/record" element={<Record />} />
      </Routes>
    </MemoryRouter>,
  );

describe("useListParams", () => {
  it("keeps the filter and the page through a record and Back", () => {
    app();
    fireEvent.click(screen.getByText("missing"));
    fireEvent.click(screen.getByText("next"));
    fireEvent.click(screen.getByText("next"));
    fireEvent.click(screen.getByText("next"));
    expect(screen.getByTestId("where")).toHaveTextContent("?missing=1&page=4");
    fireEvent.click(screen.getByText("open"));
    fireEvent.click(screen.getByText("back"));
    expect(screen.getByTestId("page")).toHaveTextContent("3");
    expect(screen.getByTestId("where")).toHaveTextContent("?missing=1&page=4");
  });

  it("a new filter or search starts again on the first page", async () => {
    app("/list?page=4");
    fireEvent.click(screen.getByText("missing"));
    expect(screen.getByTestId("where")).toHaveTextContent("?missing=1");
    fireEvent.click(screen.getByText("next"));
    fireEvent.change(screen.getByLabelText("search"), { target: { value: "ana " } });
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(screen.getByTestId("where")).toHaveTextContent("?missing=1&q=ana");
    expect(screen.getByLabelText("search")).toHaveValue("ana ");
  });

  it("opens with what the address says", () => {
    app("/list?q=coco&page=2");
    expect(screen.getByLabelText("search")).toHaveValue("coco");
    expect(screen.getByTestId("page")).toHaveTextContent("1");
  });
});
