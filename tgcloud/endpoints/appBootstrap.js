import { getAccessibleGroupsForUser } from '../lib/auth.js';
import { requireUser, buildGroupPayload } from '../lib/endpointHelpers.js';

export default async function (input, ctx) {
  const user = requireUser(ctx);
  const accessible = await getAccessibleGroupsForUser(user.id);

  if (accessible.length === 0) {
    return {
      user,
      groups: [],
      activeGroupId: null,
      data: null,
    };
  }

  const requestedGroupId = input?.groupId != null ? Number(input.groupId) : null;
  const selected =
    (requestedGroupId != null && Number.isFinite(requestedGroupId)
      ? accessible.find((entry) => entry.group.id === requestedGroupId)
      : null) || accessible[0];

  const data = await buildGroupPayload(
    selected.group,
    user,
    selected.isAdmin,
    selected.resident,
  );

  return {
    user,
    groups: accessible.map((entry) => ({
      id: entry.group.id,
      title: entry.group.title,
      lang: entry.group.lang || 'en',
      isAdmin: entry.isAdmin,
      residentStatus: entry.resident?.status || null,
    })),
    activeGroupId: selected.group.id,
    data,
  };
}
