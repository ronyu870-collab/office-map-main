export { verifyQueryIdentity, loadDataAuthority, type DataAuthority, type VerifiedQueryIdentity } from './serverAuthority';
export { authorizePlan, restrictRankProjection, type QueryAuthority, type QueryGrant } from './admission';
export { readQuerySnapshots } from '../queries/snapshotReader';
export { authorizeScopedPlan } from './scope';
