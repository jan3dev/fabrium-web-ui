import { describe, expect, it } from "vitest";
import { describeTarget } from "./artifact-refs";

const heading = {
  kind: "element" as const,
  selector: "body > section:nth-of-type(2) > h2.title",
  html: '<h2 class="title">Our   plans</h2>',
  text: "Our   plans",
};

describe("describeTarget", () => {
  it("names an element by what it is and says, not by its selector or markup", () => {
    expect(describeTarget(heading, false)).toBe('Heading "Our plans"');
    expect(describeTarget({ ...heading, html: '<img src="a.png">', text: "" }, false)).toBe("Image");
    expect(describeTarget({ ...heading, html: "<custom-thing>x</custom-thing>", text: "x" }, false)).toBe('Element "x"');
  });

  it("shows the selector in developer mode", () => {
    expect(describeTarget(heading, true)).toBe(heading.selector);
  });

  it("names a sketch by its frame, not its pixel region", () => {
    const sketch = { kind: "text" as const, where: "sketch on slide 2", text: "region x=1, y=2, w=3, h=4 on slide 2" };
    expect(describeTarget(sketch, false)).toBe("Sketch on slide 2");
    expect(describeTarget({ kind: "text", where: "Pricing", text: "From $9" }, false)).toBe('Pricing: "From $9"');
  });
});
