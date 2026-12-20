// Whitelist final das presenças antes do JSON: quem registou fica só no audit (ADR 0011).

import type { AssemblyAttendeeSelect } from "$api/libs/postgres/schemas/assembly_attendee.ts";

export function formatAssemblyAttendeeForResponse(row: AssemblyAttendeeSelect) {
  return {
    id: row.id,
    assemblyId: row.assemblyId,
    unitId: row.unitId,
    occupantId: row.occupantId,
    convocationRound: row.convocationRound,
    permillageAtMeeting: row.permillageAtMeeting,
    isProxy: row.isProxy,
    proxyHolderOccupantId: row.proxyHolderOccupantId,
    proxyHolderExternalName: row.proxyHolderExternalName,
    arrivedAt: row.arrivedAt,
    leftAt: row.leftAt,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
