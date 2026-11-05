/**
 * The query of an access read. The agent registry is project-scoped and its
 * server query refuses a connection; every other read names the connection.
 */
export function accessReadQuery(
  endpoint: string,
  connection: { spaceID: string; projectId: string; connectionId: string },
): Record<string, string> {
  return endpoint === 'agents'
    ? { spaceID: connection.spaceID, projectId: connection.projectId }
    : {
        spaceID: connection.spaceID,
        projectId: connection.projectId,
        connectionId: connection.connectionId,
      };
}
