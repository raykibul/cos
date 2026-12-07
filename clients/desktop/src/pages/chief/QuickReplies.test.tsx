import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { QuickReplies } from "./QuickReplies";

describe("QuickReplies", () => {
  it("offers each choice as a button that answers with it", async () => {
    const onPick = vi.fn();
    render(
      <QuickReplies
        options={[
          { n: 1, title: "OTel" },
          { n: 2, title: "Deploy flake" },
        ]}
        onPick={onPick}
      />,
    );
    const group = screen.getByRole("group", { name: "Quick replies" });
    expect(group).toHaveTextContent("1OTel2Deploy flake");
    await userEvent.setup().click(screen.getByRole("button", { name: "2. Deploy flake" }));
    expect(onPick).toHaveBeenCalledWith("Go with 2: Deploy flake");
  });

  it("shows nothing without choices", () => {
    const { container } = render(<QuickReplies options={null} onPick={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
