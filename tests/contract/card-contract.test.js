import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createHassFixture,
  createNoDataFixture,
} from "../fixtures/hass-fixtures.js";

const Card = () => customElements.get("mail-and-packages-card");

function createCard(hass, config = {}) {
  const card = new (Card())();
  card.setConfig(config);
  card.hass = hass;
  return card;
}

describe("mail-and-packages-card contract", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("discovers integration entities from the registry", () => {
    const hass = createHassFixture();
    const card = createCard(hass);
    const entities = card._entities();

    expect(entities.updated).toBe("sensor.mail_updated");
    expect(entities.universal).toBe("sensor.mail_universal_packages");
    expect(entities.otp).toBe("sensor.mail_amazon_otp_code");
    expect(entities.hub).toBe("sensor.mail_amazon_hub_packages");
    expect(entities.scan).toBe("button.mail_scan_now");
  });

  it("falls back to default entity ids when registry is unavailable", () => {
    const hass = createHassFixture({ includeRegistry: false });
    const card = createCard(hass);
    const entities = card._entities();

    expect(entities.updated).toBe("sensor.mail_updated");
    expect(entities.universal).toBe("sensor.mail_universal_packages");
    expect(entities.amazon_camera).toBe("camera.mail_amazon_delivery_camera");
  });

  it("builds shipment rows with universal tracking, Amazon OTP and driver image URLs", () => {
    const hass = createHassFixture();
    const card = createCard(hass);
    const t = card._t();
    const { rows, unmatched } = card._shipments(card._entities(), t);

    expect(rows.some((row) => row.number === "00340434161094000001")).toBe(
      true,
    );
    expect(rows.some((row) => row.code === "654321")).toBe(true);
    expect(
      rows.some(
        (row) =>
          row.photo === "/api/camera_proxy/camera.mail_amazon_delivery_camera",
      ),
    ).toBe(true);
    expect(unmatched).toEqual([]);
  });

  it("binds each OTP to its own order and keeps orphan codes separate", () => {
    const hass = createHassFixture();
    hass.states["sensor.mail_amazon_packages"].attributes = {
      order: ["order-a", "order-b", "order-c"],
      tracking: { "order-a": "TBA-A", "order-b": "TBA-B", "order-c": "TBA-C" },
    };
    hass.states["sensor.mail_amazon_otp_code"].attributes = {
      code: ["654321", "123456", "999888"],
      details: [
        { order: "order-b", code: "123456" },
        { order: "orphan-order", code: "999888" },
        { order: "order-a", code: "654321" },
      ],
    };
    const card = createCard(hass);
    const { rows, unmatched } = card._shipments(card._entities(), card._t());
    const arriving = rows.filter(
      (row) => row.title === "Amazon" && row.kind === "transit",
    );
    expect(arriving.map((row) => [row.number, row.code])).toEqual([
      ["TBA-A", "654321"],
      ["TBA-B", "123456"],
      ["TBA-C", null],
    ]);
    expect(unmatched).toEqual(["999888"]);
  });

  it("renders scan controls, code bars, and letter preview images", async () => {
    const hass = createHassFixture();
    const card = createCard(hass, { letters_expanded: true });
    document.body.append(card);
    await card.updateComplete;

    const root = card.shadowRoot;
    expect(
      root.querySelector("button.iconbtn[title='Scan now']"),
    ).not.toBeNull();
    expect(root.textContent).toContain("654321");
    expect(root.textContent).toContain("HUB-77");
    expect(
      root.querySelector(
        ".letters-grid .letter img[src='/local/mail_and_packages/letter-1.jpg']",
      ),
    ).not.toBeNull();
  });

  it("renders localized labels for EN and DE", async () => {
    const hassEn = createHassFixture({ language: "en" });
    const cardEn = createCard(hassEn);
    document.body.append(cardEn);
    await cardEn.updateComplete;

    expect(cardEn.shadowRoot.textContent).toContain("in transit");

    const hassDe = createHassFixture({ language: "de" });
    const cardDe = createCard(hassDe);
    document.body.append(cardDe);
    await cardDe.updateComplete;

    expect(cardDe.shadowRoot.textContent).toContain("unterwegs");
  });

  it("uses Home Assistant theme variables in styles", () => {
    const card = createCard(createNoDataFixture());
    const styleText = card.constructor.styles.cssText;

    expect(styleText).toContain("var(--primary-text-color)");
    expect(styleText).toContain("var(--secondary-background-color)");
  });

  it("triggers scan service calls through Home Assistant API", () => {
    const hass = createHassFixture();
    hass.callService = vi.fn();
    const card = createCard(hass);

    card._scan({
      stopPropagation() {},
      currentTarget: { querySelector: () => null },
    });

    expect(hass.callService).toHaveBeenCalledWith("button", "press", {
      entity_id: "button.mail_scan_now",
    });
  });
});

it("targets only the selected mailbox and preserves old service schemas", () => {
  const hass = createHassFixture();
  hass.callService = vi.fn();
  const id = "sensor.mail_universal_packages";
  hass.entities[id].config_entry_id = "first";
  hass.entities[id + "_2"] = {
    platform: "mail_and_packages",
    config_entry_id: "second",
  };
  hass.states[id + "_2"] = {
    state: "0",
    attributes: { tracking_schema_version: 1, config_entry_id: "second" },
  };
  const card = createCard(hass, { config_entry_id: "second" });
  expect(card._entities().universal).toBe(id + "_2");
  const ev = { stopPropagation: vi.fn() };
  card._addNumber = "ABC";
  card._submitAdd(ev);
  card._confirmTarget = { number: "ABC" };
  card._submitRemove(ev);
  for (const [, , data] of hass.callService.mock.calls) {
    expect(data.config_entry_id).toBe("second");
    expect(data.tracking_number).toBe("ABC");
  }
  expect(hass.callService).toHaveBeenCalledTimes(2);
  card.setConfig({ config_entry_id: "first" });
  expect(card._entities().universal).toBe(id);
  expect(card._trackingTarget()).toEqual({});
  card.setConfig({ config_entry_id: "missing" });
  expect(card._entities().universal).toBeUndefined();
});

it("uses device identity when the HA display registry omits config entry IDs", () => {
  const hass = createHassFixture();
  const id = "sensor.mail_universal_packages";
  for (const name of ["first", "second"]) {
    const entity = id + "_" + name;
    hass.entities[entity] = { platform: "mail_and_packages", device_id: name };
    hass.states[entity] = {
      state: "0",
      attributes: { tracking_schema_version: 1, config_entry_id: name },
    };
    hass.entities["button.scan_now_" + name] = {
      platform: "mail_and_packages",
      device_id: name,
    };
  }
  const card = createCard(hass);
  expect(card._entities()).toEqual({});
  card.setConfig({ config_entry_id: "first" });
  expect(card._entities().scan).toBe("button.scan_now_first");
  card._openConfirm({ number: "private" });
  card._addNumber = "private";
  card.setConfig({ config_entry_id: "second" });
  expect(card._confirmTarget).toBeNull();
  expect(card._addNumber).toBe("");
  expect(card._entities().scan).toBe("button.scan_now_second");
});

it("rejects unknown devices and overrides from another mailbox", () => {
  const hass = createHassFixture();
  const id = "sensor.mail_universal_packages";
  hass.entities[id].device_id = "one";
  hass.states[id].attributes.config_entry_id = "first";
  const history = "sensor.mail_packages_history_2";
  hass.entities[history] = { platform: "mail_and_packages", device_id: "two" };
  const card = createCard(hass);
  expect(card._entities()).toEqual({});
  card.setConfig({ config_entry_id: "first", history });
  expect(card._entities()).toEqual({});
  hass.entities[history].config_entry_id = "second";
  expect(card._entities()).toEqual({});
});

it("renders an optional pickup-ready count and deadline without requiring it", async () => {
  const hass = createHassFixture();
  const id = "sensor.mail_packages_ready";
  hass.entities[id] = { platform: "mail_and_packages" };
  hass.states[id] = {
    state: "2",
    attributes: { next_pickup_deadline: "2026-12-24T16:30:00+01:00" },
  };
  const card = createCard(hass);
  document.body.append(card);
  await card.updateComplete;

  expect(card._entities().ready).toBe(id);
  const ready = card.shadowRoot.querySelector(".chip.ready");
  expect(ready.textContent).toContain("2 ready for pickup");
  expect(ready.textContent).toContain("Next pickup deadline");

  const legacy = createCard(createHassFixture());
  document.body.append(legacy);
  await legacy.updateComplete;
  expect(legacy.shadowRoot.querySelector(".chip.ready")).toBeNull();
});

it("keeps the empty state when pickup is the only hidden summary", async () => {
  const hass = createNoDataFixture();
  hass.entities["sensor.mail_updated"] = { platform: "mail_and_packages" };
  hass.states["sensor.mail_updated"] = { state: "on", attributes: {} };
  const id = "sensor.mail_packages_ready";
  hass.entities[id] = { platform: "mail_and_packages" };
  hass.states[id] = { state: "2", attributes: {} };
  const card = createCard(hass, { show_summary: false });
  document.body.append(card);
  await card.updateComplete;

  expect(card._entities().ready).toBe(id);
  expect(card.shadowRoot.querySelector(".chip.ready")).toBeNull();
  expect(card.shadowRoot.querySelector(".empty")).not.toBeNull();
});

it("does not discover pickup-ready entities owned by another mailbox", () => {
  const hass = createHassFixture();
  for (const entity of Object.values(hass.entities)) {
    entity.config_entry_id = "mailbox-a";
  }
  hass.entities["sensor.mail_packages_ready"] = {
    platform: "mail_and_packages",
    config_entry_id: "mailbox-b",
  };
  hass.states["sensor.mail_packages_ready"] = { state: "2", attributes: {} };
  const card = createCard(hass, { config_entry_id: "mailbox-a" });
  expect(card._entities().ready).toBeUndefined();
});

describe("Amazon delay summary", () => {
  const id = "sensor.mail_amazon_exception";

  it.each([
    ["de", "2 Amazon verspätet"],
    ["en", "2 Amazon delayed"],
  ])("shows a delay in %s", async (language, label) => {
    const hass = createNoDataFixture({ language });
    hass.states["sensor.mail_updated"] = { state: "unknown", attributes: {} };
    hass.states[id] = { state: "2", attributes: { order: ["private-order"] } };
    const card = createCard(hass);
    const open = vi.spyOn(card, "_moreInfo");
    document.body.append(card);
    await card.updateComplete;
    const chip = card.shadowRoot.querySelector(".chip.amazon-delayed");
    expect(chip.textContent).toContain(label);
    expect(card.shadowRoot.textContent).not.toContain("private-order");
    chip.click();
    expect(open).toHaveBeenCalledWith(id);
    card.remove();
  });

  it.each(["0", "unknown", "unavailable"])("hides %s delays", async (state) => {
    const hass = createHassFixture();
    hass.entities[id] = { platform: "mail_and_packages" };
    hass.states[id] = { state, attributes: {} };
    const card = createCard(hass);
    document.body.append(card);
    await card.updateComplete;
    expect(card.shadowRoot.querySelector(".chip.amazon-delayed")).toBeNull();
    card.remove();
  });

  it("rejects cross-mailbox delay discovery and overrides", () => {
    const hass = createHassFixture();
    for (const entity of Object.values(hass.entities)) {
      entity.config_entry_id = "first";
    }
    hass.entities[id] = {
      platform: "mail_and_packages",
      config_entry_id: "second",
    };
    hass.states[id] = { state: "2", attributes: {} };
    const config = { config_entry_id: "first" };
    const found = createCard(hass, config)._entities();
    expect(found.amazon_exception).toBeUndefined();
    const card = createCard(hass, { ...config, amazon_exception: id });
    expect(card._entities()).toEqual({});
  });
});
