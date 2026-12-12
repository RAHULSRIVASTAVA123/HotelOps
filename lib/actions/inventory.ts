"use server";

import { revalidatePath } from "next/cache";

import {
  archiveProperty,
  createProperty,
  restoreProperty,
  updateProperty,
} from "@/lib/services/properties";
import { addBed, createRoom, removeBed, setBedState, updateRoom } from "@/lib/services/inventory";
import type { BedState, BillingCycle, RoomStatus } from "@/lib/domain/enums";

import { checkboxValue, listValue, successForm, toFormState, type FormState } from "./form-state";
import { resolvePropertyId, writableContextFromSession } from "./helpers";

function amenitiesFrom(formData: FormData): string[] {
  const raw = String(formData.get("amenities") ?? "");
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .slice(0, 30);
}

function propertyInput(formData: FormData) {
  return {
    name: String(formData.get("name") ?? ""),
    code: String(formData.get("code") ?? ""),
    addressLine: String(formData.get("addressLine") ?? ""),
    city: String(formData.get("city") ?? ""),
    state: String(formData.get("state") ?? ""),
    pincode: String(formData.get("pincode") ?? ""),
    contactPhone: String(formData.get("contactPhone") ?? ""),
    contactEmail: String(formData.get("contactEmail") ?? ""),
    billingCycle: String(formData.get("billingCycle") ?? "monthly") as BillingCycle,
    billingAnchorDay: String(formData.get("billingAnchorDay") ?? "1"),
    noticePeriodDays: String(formData.get("noticePeriodDays") ?? "30"),
    graceDays: String(formData.get("graceDays") ?? "5"),
    lateFeePaise: String(formData.get("lateFee") ?? "0"),
    lateFeePercentBps: String(formData.get("lateFeePercentBps") ?? "0"),
    securityDepositPaise: String(formData.get("securityDeposit") ?? "0"),
    amenities: amenitiesFrom(formData),
  };
}

export async function createPropertyAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const property = await createProperty(ctx, propertyInput(formData));
    revalidatePath("/app/settings/properties");
    revalidatePath("/app");
    return successForm(`${property.name} added.`, { propertyId: property.id });
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function updatePropertyAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const propertyId = String(formData.get("propertyId") ?? "");
    await updateProperty(ctx, propertyId, propertyInput(formData));
    revalidatePath("/app/settings/properties");
    revalidatePath(`/app/settings/properties/${propertyId}`);
    return successForm("Property settings saved.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function archivePropertyAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const propertyId = String(formData.get("propertyId") ?? "");
    const restore = checkboxValue(formData, "restore");

    if (restore) await restoreProperty(ctx, propertyId);
    else await archiveProperty(ctx, propertyId, String(formData.get("reason") ?? ""));

    revalidatePath("/app/settings/properties");
    return successForm(restore ? "Property restored." : "Property archived.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function createRoomAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx, actor } = await writableContextFromSession();
    const propertyId = resolvePropertyId(actor, String(formData.get("propertyId") ?? ""));

    const room = await createRoom(ctx, {
      propertyId,
      buildingId: "",
      code: String(formData.get("code") ?? ""),
      floor: String(formData.get("floor") ?? "0"),
      roomType: String(formData.get("roomType") ?? "standard"),
      capacity: String(formData.get("capacity") ?? "1"),
      baseRentPaise: String(formData.get("baseRent") ?? "0"),
      amenities: listValue(formData, "amenity"),
      notes: String(formData.get("notes") ?? ""),
    });

    revalidatePath("/app/rooms");
    revalidatePath("/app");
    return successForm(`Room ${room.code} added with ${room.capacity} bed(s).`);
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function updateRoomAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const roomId = String(formData.get("roomId") ?? "");

    await updateRoom(ctx, roomId, {
      buildingId: "",
      code: String(formData.get("code") ?? ""),
      floor: String(formData.get("floor") ?? "0"),
      roomType: String(formData.get("roomType") ?? "standard"),
      baseRentPaise: String(formData.get("baseRent") ?? "0"),
      amenities: listValue(formData, "amenity"),
      notes: String(formData.get("notes") ?? ""),
      status: String(formData.get("status") ?? "active") as RoomStatus,
    });

    revalidatePath("/app/rooms");
    revalidatePath(`/app/rooms/${roomId}`);
    return successForm("Room updated.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function addBedAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const bed = await addBed(ctx, String(formData.get("roomId") ?? ""));
    revalidatePath("/app/rooms");
    return successForm(`Bed ${bed.label} added.`);
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function setBedStateAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const bedId = String(formData.get("bedId") ?? "");
    await setBedState(ctx, bedId, {
      state: String(formData.get("state") ?? "vacant") as BedState,
      note: String(formData.get("note") ?? ""),
    });
    revalidatePath("/app/rooms");
    revalidatePath("/app");
    return successForm("Bed updated.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function removeBedAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    await removeBed(ctx, String(formData.get("bedId") ?? ""));
    revalidatePath("/app/rooms");
    return successForm("Bed removed.");
  } catch (error) {
    return toFormState(error, formData);
  }
}
