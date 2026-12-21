import type { PetVisualState } from "../../shared/types";
import { getPool } from "../db/pool";

export interface ParkPetSnapshot {
  speciesId: string;
  visualState: PetVisualState;
}

export interface ParkPetProvider {
  getActivePet(playerId: string): Promise<ParkPetSnapshot | null>;
}

export interface PetVisualRow {
  species_id: string;
  is_sleeping: boolean;
  health: number;
  hunger: number;
  cleanliness: number;
  mood: number;
  sick_since: Date | string | null;
}

export function resolvePetVisualState(pet: PetVisualRow): PetVisualState {
  if (pet.is_sleeping) return "SLEEPING";
  if (pet.sick_since !== null || pet.health < 40 || pet.hunger === 0) return "CRITICAL_SICK";
  if (pet.hunger < 30 || pet.cleanliness < 30 || pet.mood < 25) return "NEGLECTED";
  if (pet.hunger >= 70 && pet.mood >= 75 && pet.health >= 80) return "THRIVING";
  return "STEADY";
}

export class PostgresParkPetProvider implements ParkPetProvider {
  async getActivePet(playerId: string): Promise<ParkPetSnapshot | null> {
    const result = await getPool().query<PetVisualRow>(
      `WITH active AS (
         SELECT pet_id FROM pets WHERE owner_id = $1 ORDER BY hatched_at DESC LIMIT 1
       ), decayed AS (
         SELECT apply_pet_decay(pet_id) AS pet FROM active
       )
       SELECT (pet).species_id AS species_id, (pet).is_sleeping AS is_sleeping,
              (pet).health AS health, (pet).hunger AS hunger,
              (pet).cleanliness AS cleanliness, (pet).mood AS mood, (pet).sick_since AS sick_since
       FROM decayed`,
      [playerId],
    );
    const pet = result.rows[0];
    if (!pet) return null;
    return { speciesId: pet.species_id, visualState: resolvePetVisualState(pet) };
  }
}
