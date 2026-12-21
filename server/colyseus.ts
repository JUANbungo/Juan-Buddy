import { Server } from "colyseus";
import { ParkLobbyRoom, type ParkLobbyRoomDependencies } from "./rooms/ParkLobbyRoom";

export function registerParkLobby(server: Server, dependencies: ParkLobbyRoomDependencies = {}): void {
  server.define("park", class extends ParkLobbyRoom {
    constructor() {
      super(dependencies);
    }
  });
}
