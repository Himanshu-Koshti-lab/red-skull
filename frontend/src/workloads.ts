/** Workload kinds that support a rollout restart. */
export const RESTARTABLE = ['Deployment', 'StatefulSet', 'DaemonSet']
/** Workload kinds whose replicas can be changed. */
export const SCALABLE = ['Deployment', 'StatefulSet', 'ReplicaSet']
