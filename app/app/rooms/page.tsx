import Link from "next/link";
import { BedDouble, Plus } from "lucide-react";

import { AddBedForm, BedStateForm, RemoveBedForm, RoomForm } from "@/components/forms/inventory-forms";
import { Badge, BedStateBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { FilterChips } from "@/components/ui/nav";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { BED_STATES, type BedState } from "@/lib/domain/enums";
import { formatIsoDate } from "@/lib/domain/dates";
import { formatPaise } from "@/lib/domain/money";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { listFloors, listRoomsWithBeds, roomStatusLabel } from "@/lib/services/inventory";
import { capacityByProperty, occupancyRate } from "@/lib/services/properties";

export const metadata = { title: "Rooms & beds" };

export default async function RoomsPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; floor?: string; q?: string }>;
}) {
  const actor = await requireMember();
  const params = await searchParams;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  const propertyId = actor.activePropertyId;
  if (!propertyId) {
    return (
      <EmptyState
        title="No property selected"
        description="Create a property in Settings before adding rooms."
        action={<ButtonLink href="/app/settings/properties">Open properties</ButtonLink>}
      />
    );
  }

  const stateFilter = BED_STATES.includes(params.state as BedState)
    ? (params.state as BedState)
    : undefined;
  const floorFilter = params.floor !== undefined && params.floor !== "" ? Number(params.floor) : undefined;

  const [rooms, floors, capacityMap] = await Promise.all([
    listRoomsWithBeds(ctx, propertyId, {
      state: stateFilter,
      floor: Number.isFinite(floorFilter) ? floorFilter : undefined,
      search: params.q,
    }),
    listFloors(ctx, propertyId),
    capacityByProperty(db, [propertyId]),
  ]);

  const capacity = capacityMap.get(propertyId)!;
  const canManageRooms = hasPerm(ctx, "room:manage");
  const canManageBeds = hasPerm(ctx, "bed:manage");
  const canSetBedState = hasPerm(ctx, "bed:state");

  const countByState = (state: BedState) =>
    rooms.reduce((total, row) => total + row.beds.filter((bed) => bed.state === state).length, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Occupancy board"
        title="Rooms & beds"
        description="Each bed carries its own state. Only vacant beds are sellable — cleaning, repair and blocked beds are counted separately so the vacancy figure stays honest."
        actions={
          canManageRooms ? (
            <Modal
              trigger={
                <>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add room
                </>
              }
              triggerVariant="primary"
              triggerSize="md"
              title="Add a room"
              description="Beds are created with the room and labelled A, B, C…"
            >
              <RoomForm propertyId={propertyId} />
            </Modal>
          ) : null
        }
      />

      <StatGrid>
        <StatTile label="Rooms" value={capacity.rooms} caption={`${capacity.beds} beds in total`} />
        <StatTile
          label="Occupied"
          value={capacity.occupied}
          caption={`${occupancyRate(capacity)}% of sellable capacity committed`}
          tone="brand"
        />
        <StatTile
          label="Vacant and sellable"
          value={capacity.vacant}
          tone={capacity.vacant > 0 ? "success" : "neutral"}
          caption="Ready to allocate today"
        />
        <StatTile
          label="Held back"
          value={capacity.unavailable}
          tone={capacity.unavailable > 0 ? "info" : "neutral"}
          caption="Cleaning, repair or blocked"
        />
      </StatGrid>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterChips
          param="state"
          basePath="/app/rooms"
          activeValue={params.state}
          options={[
            { value: "", label: "All beds" },
            ...BED_STATES.map((state) => ({
              value: state,
              label: state.charAt(0).toUpperCase() + state.slice(1),
              count: countByState(state),
            })),
          ]}
        />
        {floors.length > 1 ? (
          <FilterChips
            param="floor"
            basePath="/app/rooms"
            activeValue={params.floor}
            options={[
              { value: "", label: "All floors" },
              ...floors.map((floor) => ({ value: String(floor), label: `Floor ${floor}` })),
            ]}
          />
        ) : null}
      </div>

      {rooms.length === 0 ? (
        <Card>
          <EmptyState
            icon={<BedDouble className="h-4 w-4" aria-hidden="true" />}
            title="No rooms match this view"
            description={
              params.state || params.floor
                ? "Clear the filters to see every room at this property."
                : "Add your first room and its beds to start allocating residents."
            }
            action={
              params.state || params.floor ? (
                <ButtonLink href="/app/rooms">Clear filters</ButtonLink>
              ) : null
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {rooms.map(({ room, beds }) => (
            <Card key={room.id}>
              <CardHeader
                title={
                  <span className="flex items-center gap-2">
                    Room {room.code}
                    {room.status !== "active" ? (
                      <Badge tone={room.status === "maintenance" ? "danger" : "neutral"}>
                        {roomStatusLabel(room.status)}
                      </Badge>
                    ) : null}
                  </span>
                }
                description={`Floor ${room.floor} · ${room.roomType} · ${formatPaise(room.baseRentPaise)} per bed`}
                actions={
                  canManageRooms ? (
                    <Modal
                      trigger="Edit"
                      title={`Room ${room.code}`}
                      description="Changing the status moves free beds in and out of sellable vacancy."
                    >
                      <RoomForm
                        propertyId={room.propertyId}
                        room={{
                          id: room.id,
                          code: room.code,
                          floor: room.floor,
                          roomType: room.roomType,
                          capacity: room.capacity,
                          baseRentPaise: room.baseRentPaise,
                          amenities: room.amenities,
                          notes: room.notes,
                          status: room.status,
                        }}
                      />
                    </Modal>
                  ) : null
                }
              />
              <CardBody className="space-y-2.5">
                <ul className="space-y-2">
                  {beds.map((bed) => (
                    <li
                      key={bed.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-surface-subtle px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 text-sm font-medium text-ink">
                          <span className="flex h-5 w-5 items-center justify-center rounded bg-surface text-[0.6875rem] font-semibold text-ink-muted">
                            {bed.label}
                          </span>
                          {bed.residentName ? (
                            <Link
                              href={`/app/residents/${bed.residentId}`}
                              className="truncate text-brand-text hover:underline"
                            >
                              {bed.residentName}
                            </Link>
                          ) : (
                            <span className="text-ink-muted">Empty</span>
                          )}
                        </p>
                        <p className="mt-0.5 text-[0.75rem] text-ink-subtle">
                          {bed.allocationStatus === "reserved" && bed.holdExpiresAt
                            ? `Held until ${formatIsoDate(bed.holdExpiresAt.toISOString().slice(0, 10))}`
                            : bed.startDate
                              ? `Since ${formatIsoDate(bed.startDate)}`
                              : (bed.stateNote ?? "Available for allocation")}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <BedStateBadge state={bed.state} />
                        {canSetBedState && !bed.residentId ? (
                          <Modal
                            trigger="Set"
                            triggerSize="sm"
                            triggerVariant="ghost"
                            title={`Bed ${room.code}-${bed.label}`}
                            description="Use this for cleaning turnaround, repairs and blocks."
                            width="sm"
                          >
                            <div className="space-y-5">
                              <BedStateForm
                                bedId={bed.id}
                                currentState={bed.state}
                                note={bed.stateNote}
                              />
                              {canManageBeds ? (
                                <div className="border-t border-line pt-4">
                                  <RemoveBedForm bedId={bed.id} label={bed.label} />
                                </div>
                              ) : null}
                            </div>
                          </Modal>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>

                {canManageBeds ? (
                  <Modal
                    trigger="Add a bed"
                    triggerSize="sm"
                    triggerVariant="ghost"
                    title={`Add a bed to room ${room.code}`}
                    width="sm"
                  >
                    <AddBedForm roomId={room.id} />
                  </Modal>
                ) : null}
              </CardBody>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
