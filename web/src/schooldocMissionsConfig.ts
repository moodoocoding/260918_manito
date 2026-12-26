import {call} from "./firebase";
import {connectedTaskClient} from "./schooldocMissionsApi";

// The server resolves the active Firebase student. No student name or board credential leaves this client.
export const schooldocMissionsClient = connectedTaskClient(
  ({identity: _identity,...command}) => call("studentTasks",command),null,
);
