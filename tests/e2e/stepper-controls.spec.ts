import { expect, test } from "./fixtures"
import { openPlayground, structurePanel, structureTab } from "./helpers"

test("moves through the trace with the stepper and resets to the first step", async ({ page }) => {
  await openPlayground(page)

  const panel = structurePanel(page, "Array")

  await expect(panel.getByText("Step 1 of 1", { exact: true })).toBeVisible()
  await expect(panel.getByRole("button", { name: "Step back" })).toBeDisabled()
  await expect(panel.getByRole("button", { name: "Play" })).toBeDisabled()
  await expect(panel.getByRole("button", { name: "Step forward" })).toBeDisabled()
  await expect(panel.getByRole("button", { name: "Reset trace" })).toBeDisabled()

  await panel.getByRole("spinbutton", { name: "Value", exact: true }).fill("42")
  await panel.getByRole("button", { name: "Append", exact: true }).click()

  await expect(panel.getByText("Step 3 of 3", { exact: true })).toBeVisible()
  await expect(panel.getByRole("button", { name: "Step back" })).toBeEnabled()
  await expect(panel.getByRole("button", { name: "Step forward" })).toBeDisabled()

  await panel.getByRole("button", { name: "Step back" }).click()

  await expect(panel.getByText("Step 2 of 3", { exact: true })).toBeVisible()
  await expect(panel.getByRole("button", { name: "Step back" })).toBeEnabled()
  await expect(panel.getByRole("button", { name: "Step forward" })).toBeEnabled()
  for (const name of ["Append", "Insert", "Access", "Remove", "Pop", "Clear", "Static"]) {
    await expect(panel.getByRole("button", { name, exact: true })).toBeDisabled()
  }
  await expect(panel.getByTestId("operation-availability")).toHaveText(
    "Finish the current operation to run another.",
  )

  await panel.getByRole("button", { name: "Step forward" }).click()

  await expect(panel.getByText("Step 3 of 3", { exact: true })).toBeVisible()
  await expect(panel.getByRole("button", { name: "Append", exact: true })).toBeEnabled()
  await expect(panel.getByTestId("operation-availability")).toHaveCount(0)

  await panel.getByRole("button", { name: "Reset trace" }).click()

  await expect(panel.getByText("Step 1 of 3", { exact: true })).toBeVisible()
  await expect(panel.getByRole("button", { name: "Step back" })).toBeDisabled()
  await expect(panel.getByRole("button", { name: "Step forward" })).toBeEnabled()
  await expect(panel.getByTestId("array-length")).toHaveText("length 3 / 4")
  await expect(
    panel.getByRole("img", { name: "Dynamic array with 3 of 4 slots used: 12, 7, 24." }),
  ).toBeVisible()
  await expect(panel.getByText("initial · state", { exact: true })).toBeVisible()
  await expect(panel.getByRole("list", { name: "Trace steps" }).getByRole("button")).toHaveCount(3)
  await expect(
    panel.getByRole("list", { name: "Trace steps" }).getByText("Appended 42; length 4 of 4."),
  ).toBeVisible()
  await expect(panel.getByRole("button", { name: "Append", exact: true })).toBeEnabled()
  await panel.getByRole("button", { name: "Step forward" }).click()
  await panel.getByRole("button", { name: "Step forward" }).click()
  await expect(panel.getByTestId("array-length")).toHaveText("length 4 / 4")
})

test("Linked List requires explicit targets and clears them on Reset and historical navigation", async ({
  page,
}) => {
  await openPlayground(page)
  await structureTab(page, "Linked List").click()
  const panel = structurePanel(page, "Linked List")
  const target = panel.getByLabel("Target node", { exact: true })
  await expect(target).toHaveValue("")
  for (const name of ["Insert before", "Insert after", "Remove"]) {
    await expect(panel.getByRole("button", { name, exact: true })).toBeDisabled()
  }
  await expect(panel.getByRole("button", { name: "Append", exact: true })).toBeEnabled()
  await target.selectOption("linked-list-node-2")
  for (const name of ["Insert before", "Insert after", "Remove"]) {
    await expect(panel.getByRole("button", { name, exact: true })).toBeEnabled()
  }
  await panel.getByRole("spinbutton", { name: "Value", exact: true }).fill("99")
  await panel.getByRole("button", { name: "Insert after", exact: true }).click()
  await expect(panel.getByTestId("linked-list-size")).toHaveText("4")
  await expect(target).toHaveValue("linked-list-node-2")
  await panel.getByRole("button", { name: "Reset trace" }).click()
  await expect(target).toHaveValue("")
  await expect(panel.getByTestId("linked-list-size")).toHaveText("3")
  await expect(panel.getByRole("list", { name: "Trace steps" }).getByRole("button")).toHaveCount(4)
  await target.selectOption("linked-list-node-2")
  await panel.getByRole("button", { name: "Step forward" }).click()
  await expect(target).toHaveValue("")
  await expect(panel.getByRole("button", { name: "Traverse", exact: true })).toBeDisabled()
  const trace = panel.getByRole("list", { name: "Trace steps" })
  await trace.getByRole("button", { name: /Inserted 99 after 7; size 4/ }).click()
  await expect(panel.getByRole("button", { name: "Traverse", exact: true })).toBeEnabled()
  await expect(panel.getByRole("button", { name: "Remove", exact: true })).toBeDisabled()
  await target.selectOption("linked-list-node-4")
  await panel.getByRole("button", { name: "Remove", exact: true }).click()
  await expect(panel.getByTestId("linked-list-size")).toHaveText("3")
  await expect(target).toHaveValue("")
})

test("changes playback speed from the speed controls and keyboard", async ({ page }) => {
  await openPlayground(page)

  const panel = structurePanel(page, "Array")
  const speed = panel.getByRole("group", { name: "Playback speed" })

  await expect(speed.getByRole("button", { name: "1×" })).toHaveAttribute("aria-pressed", "true")

  await speed.getByRole("button", { name: "1.5×" }).click()

  await expect(speed.getByRole("button", { name: "1.5×" })).toHaveAttribute("aria-pressed", "true")
  await expect(speed.getByRole("button", { name: "1×" })).toHaveAttribute("aria-pressed", "false")

  await speed.getByRole("button", { name: "2×" }).click()

  await expect(speed.getByRole("button", { name: "2×" })).toHaveAttribute("aria-pressed", "true")

  await page.keyboard.press("[")

  await expect(speed.getByRole("button", { name: "1.5×" })).toHaveAttribute("aria-pressed", "true")

  await page.keyboard.press("]")

  await expect(speed.getByRole("button", { name: "2×" })).toHaveAttribute("aria-pressed", "true")
})
