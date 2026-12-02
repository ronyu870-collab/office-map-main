export { verifyQueryIdentity, loadDataAuthority, type DataAuthority, type VerifiedQueryIdentity } from '../../intelligence/query/serverAuthority';
export { authorizePlan, restrictRankProjection, type QueryAuthority, type QueryGrant } from '../../intelligence/query/admission';
export { readQuerySnapshots } from '../../intelligence/query/snapshotReader';
export { authorizeScopedPlan } from './scope';
