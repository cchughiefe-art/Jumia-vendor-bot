import test from "node:test";
import assert from "node:assert/strict";
import { orderStatus, shipmentStatuses, shipmentDetails } from "../src/orders/status.js";

test("order status normalizes Jumia cancellation spelling and separators", () => {
  assert.equal(orderStatus("cancelled"), "CANCELED");
  assert.equal(orderStatus("ready-to-ship"), "READY_TO_SHIP");
  assert.equal(shipmentStatuses[orderStatus("DELIVERED")], "Delivered");
});

test("shipment details summarizes unique tracking numbers and observed history", () => {
  const result = shipmentDetails({ history: [{ at: Date.UTC(2026, 0, 1), states: [{ status: "SHIPPED" }, { status: "SHIPPED" }] }] }, [
    { trackingNumber: "TRACK-1" }, { trackingNumber: "TRACK-1" }, { trackingNumber: "TRACK-2" },
  ]);
  assert.match(result, /TRACK-1, TRACK-2/);
  assert.match(result, /Shipped/);
  assert.match(result, /Refresh checks Jumia again/);
});
