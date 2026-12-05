import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { hydrateRoot, type Root } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RegistrationForm } from "@/components/students/registration-form"
import { ApiError, invalidResponseError, networkError, timeoutError } from "@/lib/api/errors"
import type { Student } from "@/lib/api/types"

const createStudentMock = vi.hoisted(() => vi.fn())
const getHealthMock = vi.hoisted(() => vi.fn())

vi.mock("@/lib/api/students", () => ({
  createStudent: createStudentMock,
  getHealth: getHealthMock,
}))

const API_URL = "https://api.example.com"

const STUDENT: Student = {
  studentId: "3f1d2c9b-7a44-4e1c-9f2a-0d2c8e5b1a77",
  fullName: "Ada Lovelace",
  group: "CS-101",
  createdAt: "2026-11-11T18:00:00.000Z",
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })

  return { promise, resolve, reject }
}

function fillForm(fullName = "Ada Lovelace", group = "CS-101") {
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: fullName } })
  fireEvent.change(screen.getByLabelText("Group"), { target: { value: group } })
}

function submitForm() {
  fireEvent.click(screen.getByRole("button", { name: "Register student" }))
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_API_BASE_URL = API_URL
  createStudentMock.mockReset()
  getHealthMock.mockReset()
})

afterEach(() => {
  delete process.env.NEXT_PUBLIC_API_BASE_URL
})

describe("registration form submission", () => {
  it("keeps server-rendered fields and submission disabled until hydration, then accepts input", async () => {
    createStudentMock.mockResolvedValue(STUDENT)
    const host = document.createElement("div")
    host.innerHTML = renderToString(<RegistrationForm />)
    document.body.append(host)
    let root: Root | undefined
    try {
      const form = within(host)
      expect(form.getByLabelText("Full name")).toBeDisabled()
      expect(form.getByLabelText("Group")).toBeDisabled()
      expect(form.getByRole("button", { name: "Register student" })).toBeDisabled()
      expect(createStudentMock).not.toHaveBeenCalled()

      await act(async () => {
        root = hydrateRoot(host, <RegistrationForm />)
      })
      await waitFor(() => expect(form.getByLabelText("Full name")).toBeEnabled())
      expect(form.getByLabelText("Group")).toBeEnabled()
      expect(form.getByRole("button", { name: "Register student" })).toBeEnabled()
      fireEvent.change(form.getByLabelText("Full name"), { target: { value: "  Ada Lovelace  " } })
      fireEvent.change(form.getByLabelText("Group"), { target: { value: " CS-101 " } })
      fireEvent.click(form.getByRole("button", { name: "Register student" }))
      expect(await form.findByRole("heading", { name: "Registration confirmed" })).toBeVisible()
      expect(createStudentMock).toHaveBeenCalledOnce()
      expect(createStudentMock).toHaveBeenCalledWith(
        { fullName: "Ada Lovelace", group: "CS-101" },
        { signal: expect.any(AbortSignal) },
      )
    } finally {
      await act(async () => root?.unmount())
      host.remove()
    }
  })

  it("sends the trimmed payload once and renders the server receipt", async () => {
    createStudentMock.mockResolvedValue(STUDENT)
    render(<RegistrationForm />)

    fillForm("  Ada Lovelace  ", "  CS-101  ")
    submitForm()

    await waitFor(() => expect(createStudentMock).toHaveBeenCalledTimes(1))

    expect(createStudentMock).toHaveBeenCalledWith(
      { fullName: "Ada Lovelace", group: "CS-101" },
      { signal: expect.any(AbortSignal) },
    )

    expect(await screen.findByRole("heading", { name: "Registration confirmed" })).toBeVisible()
    expect(screen.getByText(STUDENT.fullName)).toBeVisible()
    expect(screen.getByText(STUDENT.group)).toBeVisible()
    expect(screen.getByText(STUDENT.studentId)).toBeVisible()

    const time = document.querySelector("time")

    expect(time).toHaveAttribute("datetime", STUDENT.createdAt)
    expect(screen.queryByLabelText("Full name")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Register another student" })).toBeVisible()
    expect(screen.getByRole("link", { name: "Back to playground" })).toHaveAttribute("href", "/")
    expect(getHealthMock).not.toHaveBeenCalled()
  })

  it("shows field errors, focuses the first invalid field, and sends nothing", () => {
    render(<RegistrationForm />)

    submitForm()

    const fullName = screen.getByLabelText("Full name")
    const group = screen.getByLabelText("Group")

    expect(screen.getByText("Enter your full name.")).toBeVisible()
    expect(screen.getByText("Enter your group.")).toBeVisible()
    expect(fullName).toHaveAttribute("aria-invalid", "true")
    expect(fullName).toHaveAttribute("aria-describedby", "full-name-hint full-name-error")
    expect(group).toHaveAttribute("aria-invalid", "true")
    expect(group).toHaveAttribute("aria-describedby", "group-hint group-error")
    expect(fullName).toHaveFocus()
    expect(createStudentMock).not.toHaveBeenCalled()
  })

  it("shows an inline error for invisible input without calling createStudent", () => {
    render(<RegistrationForm />)

    fillForm("\u200B")
    submitForm()

    expect(screen.getByText("Full name contains characters that are not supported.")).toBeVisible()
    expect(screen.getByLabelText("Full name")).toHaveFocus()
    expect(createStudentMock).not.toHaveBeenCalled()
  })

  it("disables the submit button while a request is pending", async () => {
    const request = deferred<Student>()
    createStudentMock.mockReturnValue(request.promise)
    render(<RegistrationForm />)

    fillForm()
    submitForm()

    const pendingButton = await screen.findByRole("button", { name: "Registering…" })

    expect(pendingButton).toBeDisabled()
    expect(screen.getByText("Sending your registration…")).toBeVisible()

    await act(async () => {
      request.resolve(STUDENT)
    })

    expect(await screen.findByText("Registration confirmed")).toBeVisible()
  })

  it("sends only one request for two submissions in the same tick", async () => {
    const request = deferred<Student>()
    createStudentMock.mockReturnValue(request.promise)
    render(<RegistrationForm />)

    fillForm()

    const form = screen.getByRole("form", { name: "Registration details" })

    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    })

    expect(createStudentMock).toHaveBeenCalledTimes(1)

    await act(async () => {
      request.resolve(STUDENT)
    })
  })

  it("resets only after the user asks to register another student", async () => {
    createStudentMock.mockResolvedValue(STUDENT)
    render(<RegistrationForm />)

    fillForm()
    submitForm()

    await screen.findByRole("heading", { name: "Registration confirmed" })

    fireEvent.click(screen.getByRole("button", { name: "Register another student" }))

    const fullName = screen.getByLabelText("Full name")
    const group = screen.getByLabelText("Group")

    expect(fullName).toHaveValue("")
    expect(group).toHaveValue("")
    await waitFor(() => expect(fullName).toHaveFocus())
  })
})

describe("registration API failures", () => {
  it("maps a documented 400 field error to the matching inline message", async () => {
    createStudentMock.mockRejectedValue(
      new ApiError("http", "The request was rejected.", {
        status: 400,
        serverMessage: "fullName must be at most 200 characters",
      }),
    )
    render(<RegistrationForm />)

    fillForm()
    submitForm()

    expect(await screen.findByText("Full name must be 200 characters or fewer.")).toBeVisible()
    expect(screen.getByLabelText("Full name")).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByLabelText("Full name")).toHaveFocus()
    expect(screen.getByRole("button", { name: "Register student" })).toBeEnabled()
    expect(createStudentMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    [
      "fullName contains unsupported characters",
      "Full name",
      "Full name contains characters that are not supported.",
    ],
    [
      "fullName must contain visible characters",
      "Full name",
      "Enter a full name that includes visible characters.",
    ],
    [
      "group contains unsupported characters",
      "Group",
      "Group contains characters that are not supported.",
    ],
    [
      "group must contain visible characters",
      "Group",
      "Enter a group that includes visible characters.",
    ],
  ])("maps HTTP 400 %s to its inline field error", async (serverMessage, label, inlineMessage) => {
    createStudentMock.mockRejectedValue(
      new ApiError("http", "The request was rejected.", { status: 400, serverMessage }),
    )
    render(<RegistrationForm />)

    fillForm()
    submitForm()

    expect(await screen.findByText(inlineMessage)).toBeVisible()
    const field = screen.getByLabelText(label)
    expect(field).toHaveAttribute("aria-invalid", "true")
    expect(field).toHaveAccessibleDescription(expect.stringContaining(inlineMessage))
    expect(field).toHaveFocus()
    expect(createStudentMock).toHaveBeenCalledTimes(1)
  })

  it("shows actionable feedback for a generic HTTP 400", async () => {
    createStudentMock.mockRejectedValue(
      new ApiError("http", "The request was rejected.", {
        status: 400,
        serverMessage: "Request body must be a JSON object",
      }),
    )
    render(<RegistrationForm />)

    fillForm()
    submitForm()

    expect(await screen.findByText("Check your details")).toBeVisible()
    expect(screen.getByText(/The service rejected the registration/i)).toBeVisible()
    expect(screen.getByRole("button", { name: "Register student" })).toBeEnabled()
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
  })

  it.each([413, 415])("shows a safe, non-ambiguous error for HTTP %s", async (status) => {
    createStudentMock.mockRejectedValue(
      new ApiError("http", `Request failed with status ${status}.`, { status }),
    )
    render(<RegistrationForm />)

    fillForm()
    submitForm()

    expect(await screen.findByText("Request not accepted")).toBeVisible()
    expect(screen.getByText(/rejected the request before saving anything/i)).toBeVisible()
    expect(screen.getByRole("button", { name: "Register student" })).toBeEnabled()
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Full name")).toHaveValue("Ada Lovelace")
  })

  const ambiguousCases: ReadonlyArray<readonly [string, unknown]> = [
    ["HTTP 429", new ApiError("http", "Too many requests. Try again later.", { status: 429 })],
    ["HTTP 500", new ApiError("http", "The service is temporarily unavailable.", { status: 500 })],
    ["timeout", timeoutError()],
    ["network failure", networkError()],
  ]

  it.each(ambiguousCases)(
    "treats %s as uncertain and requires explicit acknowledgement",
    async (_label, error) => {
      createStudentMock.mockRejectedValue(error)
      render(<RegistrationForm />)

      fillForm()
      submitForm()

      expect(await screen.findByText("Registration may have completed")).toBeVisible()
      expect(screen.getByText(/could create a duplicate record/i)).toBeVisible()
      expect(screen.getByText(/No automatic retry was attempted/i)).toBeVisible()
      expect(screen.getByLabelText("Full name")).toHaveValue("Ada Lovelace")
      expect(screen.getByLabelText("Group")).toHaveValue("CS-101")

      const acknowledgement = screen.getByRole("checkbox", {
        name: "I understand this student may already be registered.",
      })

      expect(acknowledgement).not.toBeChecked()
      expect(screen.getByRole("button", { name: "Register student" })).toBeDisabled()
      expect(createStudentMock).toHaveBeenCalledTimes(1)
    },
  )

  it("allows another submission only after the uncertain result is acknowledged", async () => {
    createStudentMock
      .mockRejectedValueOnce(
        new ApiError("http", "The service is temporarily unavailable.", { status: 500 }),
      )
      .mockResolvedValueOnce(STUDENT)
    render(<RegistrationForm />)

    fillForm()
    submitForm()

    await screen.findByText("Registration may have completed")

    const form = screen.getByRole("form", { name: "Registration details" })

    fireEvent.submit(form)
    expect(createStudentMock).toHaveBeenCalledTimes(1)

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "I understand this student may already be registered.",
      }),
    )

    expect(screen.getByRole("button", { name: "Register student" })).toBeEnabled()

    fireEvent.click(screen.getByRole("button", { name: "Register student" }))

    await waitFor(() => expect(createStudentMock).toHaveBeenCalledTimes(2))
    expect(await screen.findByText("Registration confirmed")).toBeVisible()
  })

  it("treats an invalid success response as unconfirmed, never as not registered", async () => {
    createStudentMock.mockRejectedValue(invalidResponseError())
    render(<RegistrationForm />)

    fillForm()
    submitForm()

    expect(await screen.findByText("Registration could not be confirmed")).toBeVisible()
    expect(screen.getByText(/may have succeeded/i)).toBeVisible()
    expect(screen.queryByText(/not registered/i)).not.toBeInTheDocument()
    expect(screen.queryByText("Registration confirmed")).not.toBeInTheDocument()
    expect(
      screen.getByRole("checkbox", {
        name: "I understand this student may already be registered.",
      }),
    ).toBeVisible()
  })

  it("renders student-provided strings as text rather than HTML", async () => {
    const unsafeStudent: Student = {
      ...STUDENT,
      fullName: '<img src=x onerror="window.__xss=1">',
      group: "<script>window.__xss=2</script>",
    }

    createStudentMock.mockResolvedValue(unsafeStudent)
    render(<RegistrationForm />)

    fillForm()
    submitForm()

    const heading = await screen.findByRole("heading", { name: "Registration confirmed" })
    const panel = heading.closest('[role="status"]')

    expect(screen.getByText(unsafeStudent.fullName)).toBeVisible()
    expect(screen.getByText(unsafeStudent.group)).toBeVisible()
    expect(panel?.querySelector("img")).toBeNull()
    expect(panel?.querySelector("script")).toBeNull()
    expect((window as Window & { __xss?: number }).__xss).toBeUndefined()
  })
})

describe("registration safety", () => {
  it("warns before leaving with unsaved details and stops warning after success", async () => {
    createStudentMock.mockResolvedValue(STUDENT)
    render(<RegistrationForm />)

    const cleanUnload = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(cleanUnload)
    expect(cleanUnload.defaultPrevented).toBe(false)

    fillForm()
    const dirtyUnload = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(dirtyUnload)
    expect(dirtyUnload.defaultPrevented).toBe(true)

    submitForm()
    await screen.findByRole("heading", { name: "Registration confirmed" })

    // The success state removes the beforeunload listener in a passive effect.
    // Flush that effect before exercising the browser event.
    await act(async () => {
      await Promise.resolve()
    })

    const confirmedUnload = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(confirmedUnload)
    expect(confirmedUnload.defaultPrevented).toBe(false)
  })

  it("does not lose the uncertainty warning after a locally invalid resubmission", async () => {
    createStudentMock.mockRejectedValue(networkError())
    render(<RegistrationForm />)
    fillForm()
    submitForm()
    await screen.findByText("Registration may have completed")

    fireEvent.click(screen.getByRole("checkbox"))
    fireEvent.change(screen.getByLabelText("Group"), { target: { value: " " } })
    submitForm()

    expect(screen.getByText("Enter your group.")).toBeVisible()
    expect(screen.getByText("Registration may have completed")).toBeVisible()
    expect(createStudentMock).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole("checkbox"))
    fillForm()
    fireEvent.submit(screen.getByRole("form", { name: "Registration details" }))
    expect(createStudentMock).toHaveBeenCalledTimes(1)
  })

  it("requires a new acknowledgement after each ambiguous attempt", async () => {
    createStudentMock.mockRejectedValue(networkError())
    render(<RegistrationForm />)
    fillForm()
    submitForm()
    await screen.findByText("Registration may have completed")

    fireEvent.click(screen.getByRole("checkbox"))
    submitForm()
    await waitFor(() => expect(screen.getByRole("checkbox")).not.toBeChecked())

    expect(screen.getByRole("button", { name: "Register student" })).toBeDisabled()
    expect(createStudentMock).toHaveBeenCalledTimes(2)
  })

  it("shows a safe unavailable state and sends nothing without API configuration", () => {
    delete process.env.NEXT_PUBLIC_API_BASE_URL
    render(<RegistrationForm />)

    expect(screen.getByText("Registration unavailable")).toBeVisible()
    expect(screen.getByText(/Student registration is not available/i)).toBeVisible()
    expect(screen.queryByLabelText("Full name")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Register student" })).not.toBeInTheDocument()
    expect(screen.getByText(/API status is unavailable/i)).toBeVisible()
    expect(createStudentMock).not.toHaveBeenCalled()
    expect(getHealthMock).not.toHaveBeenCalled()
  })

  it("aborts the request and ignores its response when unmounted", async () => {
    const request = deferred<Student>()
    createStudentMock.mockReturnValue(request.promise)
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { unmount } = render(<RegistrationForm />)

    fillForm()
    submitForm()

    await waitFor(() => expect(createStudentMock).toHaveBeenCalledTimes(1))

    const options = createStudentMock.mock.calls[0][1] as { signal: AbortSignal }

    expect(options.signal.aborted).toBe(false)

    unmount()

    expect(options.signal.aborted).toBe(true)

    await act(async () => {
      request.resolve(STUDENT)
    })

    expect(consoleError).not.toHaveBeenCalled()
    expect(createStudentMock).toHaveBeenCalledTimes(1)

    consoleError.mockRestore()
  })
})
