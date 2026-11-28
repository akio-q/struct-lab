import { expect, test as base } from "@playwright/test"
import { installNetworkGuard } from "./network-guard"

/** All browser traffic must stay local; API calls require an explicit mock. */
export const test = base.extend<{ networkGuard: void }>({
  networkGuard: [
    async ({ context, baseURL }, provide) => {
      if (!baseURL) throw new Error("The network guard requires an explicit application baseURL")
      const { unexpected } = await installNetworkGuard(context, baseURL)

      await provide()

      expect(unexpected, "Unexpected external or unmocked API requests were blocked").toEqual([])
    },
    { auto: true },
  ],
})

export { expect }
