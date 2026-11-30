import ntuCcds from '../../../profiles/ntu-ccds.json';
import { compileProfile, type CompiledProfile, type LayoutProfileData } from '../../domain/import/profile';

/** The layout profile for NTU CCDS curriculum documents. A new faculty is a new JSON file here, not new code. */
export const ntuCcdsProfile: CompiledProfile = compileProfile(ntuCcds as unknown as LayoutProfileData);
