"use client";

import { useActionState, useEffect } from "react";

import {
  AmountInput,
  FormActions,
  FormRow,
  Select,
  SubmitButton,
  TextArea,
  TextInput,
} from "@/components/ui/form";
import { useModal } from "@/components/ui/modal";
import {
  addBedAction,
  createRoomAction,
  removeBedAction,
  setBedStateAction,
  updateRoomAction,
} from "@/lib/actions/inventory";
import { idleForm } from "@/lib/actions/form-state";
import { BED_STATE_LABELS, ROOM_STATUSES, UNSELLABLE_BED_STATES } from "@/lib/domain/enums";
import { ROOM_TYPE_SUGGESTIONS, roomStatusLabel } from "@/lib/services/inventory";
import { paiseToRupees } from "@/lib/domain/money";

import { FormResult, Hidden } from "./common";

export interface RoomFormValues {
  id?: string;
  code: string;
  floor: number;
  roomType: string;
  capacity: number;
  baseRentPaise: number;
  amenities: string[];
  notes: string | null;
  status?: string;
}

const AMENITY_OPTIONS = [
  "Attached bathroom",
  "Air conditioning",
  "Balcony",
  "Study desk",
  "Wardrobe",
  "Geyser",
  "Ground floor access",
];

export function RoomForm({
  propertyId,
  room,
}: {
  propertyId: string;
  room?: RoomFormValues;
}) {
  const [state, action] = useActionState(room?.id ? updateRoomAction : createRoomAction, idleForm);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 800);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  const values = state.values ?? {};

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ propertyId, roomId: room?.id }} />
      <FormResult state={state} />

      <FormRow>
        <TextInput
          label="Room number"
          name="code"
          required
          placeholder="201"
          defaultValue={values.code ?? room?.code}
          error={state.fieldErrors?.code}
        />
        <TextInput
          label="Floor"
          name="floor"
          type="number"
          min={-2}
          max={60}
          required
          defaultValue={values.floor ?? String(room?.floor ?? 1)}
          error={state.fieldErrors?.floor}
        />
      </FormRow>

      <FormRow>
        <Select
          label="Room type"
          name="roomType"
          defaultValue={values.roomType ?? room?.roomType ?? "standard"}
          error={state.fieldErrors?.roomType}
        >
          {ROOM_TYPE_SUGGESTIONS.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </Select>

        {room?.id ? (
          <Select
            label="Status"
            name="status"
            defaultValue={values.status ?? room.status ?? "active"}
            hint="Marking a room under maintenance takes its free beds out of sellable vacancy."
            error={state.fieldErrors?.status}
          >
            {ROOM_STATUSES.map((status) => (
              <option key={status} value={status}>
                {roomStatusLabel(status)}
              </option>
            ))}
          </Select>
        ) : (
          <TextInput
            label="Beds in this room"
            name="capacity"
            type="number"
            min={1}
            max={20}
            required
            hint="One bed record is created for each place, labelled A, B, C…"
            defaultValue={values.capacity ?? "2"}
            error={state.fieldErrors?.capacity}
          />
        )}
      </FormRow>

      <AmountInput
        label="Rent per bed each month"
        name="baseRent"
        required
        placeholder="9000"
        hint="Used as the default when a bed is allocated; it can be changed per resident."
        defaultValue={
          values.baseRent ?? (room ? String(paiseToRupees(room.baseRentPaise)) : "")
        }
        error={state.fieldErrors?.baseRentPaise}
      />

      <fieldset className="space-y-2">
        <legend className="text-[0.8125rem] font-medium text-ink">Amenities</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {AMENITY_OPTIONS.map((amenity) => (
            <label key={amenity} className="flex items-center gap-2 text-[0.8125rem] text-ink-muted">
              <input
                type="checkbox"
                name="amenity"
                value={amenity}
                defaultChecked={room?.amenities.includes(amenity)}
                className="h-4 w-4 rounded border-line-strong accent-[var(--brand)]"
              />
              {amenity}
            </label>
          ))}
        </div>
      </fieldset>

      <TextArea
        label="Notes"
        name="notes"
        rows={2}
        placeholder="Anything staff should know about this room"
        defaultValue={values.notes ?? room?.notes ?? ""}
        error={state.fieldErrors?.notes}
      />

      <FormActions>
        <SubmitButton pendingLabel="Saving…">{room?.id ? "Save room" : "Add room"}</SubmitButton>
      </FormActions>
    </form>
  );
}

export function BedStateForm({
  bedId,
  currentState,
  note,
}: {
  bedId: string;
  currentState: string;
  note: string | null;
}) {
  const [state, action] = useActionState(setBedStateAction, idleForm);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 700);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ bedId }} />
      <FormResult state={state} />

      <Select
        label="Bed state"
        name="state"
        defaultValue={currentState === "vacant" ? "cleaning" : currentState}
        hint="Occupied and reserved follow the allocation, so they are set by allocating a resident."
        error={state.fieldErrors?.state}
      >
        {["vacant", ...UNSELLABLE_BED_STATES].map((value) => (
          <option key={value} value={value}>
            {BED_STATE_LABELS[value as keyof typeof BED_STATE_LABELS]}
          </option>
        ))}
      </Select>

      <TextInput
        label="Note"
        name="note"
        placeholder="Carpenter booked for Tuesday"
        defaultValue={note ?? ""}
        error={state.fieldErrors?.note}
      />

      <FormActions>
        <SubmitButton pendingLabel="Saving…">Update bed</SubmitButton>
      </FormActions>
    </form>
  );
}

export function AddBedForm({ roomId }: { roomId: string }) {
  const [state, action] = useActionState(addBedAction, idleForm);
  return (
    <form action={action} className="space-y-3">
      <Hidden values={{ roomId }} />
      <FormResult state={state} />
      <p className="text-[0.8125rem] text-ink-muted">
        A new bed is added to this room with the next free label, and the room capacity follows the
        bed records.
      </p>
      <FormActions>
        <SubmitButton pendingLabel="Adding…">Add a bed</SubmitButton>
      </FormActions>
    </form>
  );
}

export function RemoveBedForm({ bedId, label }: { bedId: string; label: string }) {
  const [state, action] = useActionState(removeBedAction, idleForm);
  return (
    <form action={action} className="space-y-3">
      <Hidden values={{ bedId }} />
      <FormResult state={state} />
      <p className="text-[0.8125rem] text-ink-muted">
        Bed {label} will be deleted. This is only possible while it has never been allocated; a bed
        with history is kept and can be blocked instead.
      </p>
      <FormActions>
        <SubmitButton variant="danger" pendingLabel="Removing…">
          Remove bed {label}
        </SubmitButton>
      </FormActions>
    </form>
  );
}
