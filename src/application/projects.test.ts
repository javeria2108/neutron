import { expect, test } from "vitest";
import { checkoutScenario } from "../domain/model/checkout";
import { newService } from "../domain/model/scenario";
import { readProject, writeProject, type Project } from "./projects";

test("project JSON preserves views, history, and incomplete drafts", () => {
  const draft = checkoutScenario();
  draft.nodes.push(newService("unattached", "Unattached", "Service"));
  const project: Project = {
    id: "8fd79484-cc7a-4d34-b31f-4412844a90b0", schemaVersion: 1, title: "Checkout",
    assumptions: "Example", updatedAt: "2026-11-29T00:00:00.000Z", activeView: 1,
    views: [{ name: "Overview", draft }, { name: "Checkout", draft, positions: { gateway: { x: 2, y: 4 } } }],
    history: [{ role: "user", text: "Explain the checkout." }],
    changes: [{ number: 1, view: "Checkout", text: "Added Unattached." }],
  };
  expect(readProject(writeProject(project))).toEqual(project);
  expect(() => readProject(JSON.stringify({ ...project, schemaVersion: 2 }))).toThrow("Invalid project");
  expect(() => readProject(JSON.stringify({ ...project, activeView: 4 }))).toThrow("active view");
  draft.edges[0].target = "missing";
  expect(() => writeProject(project)).toThrow("existing services");
});
