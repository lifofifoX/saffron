// A send is built only from a sync this recent, so Send screens sync often enough to keep one.
export const maximumSyncAgeMilliseconds = 15_000

// Home and Receive sync this often, and a site's reads accept a sync this recent.
export const browsingSyncMilliseconds = 30_000

// A sync reads the addresses it knows while it scans for others, and shows that read only if the
// scan ended within this long of the read's start. A slower scan leaves the read older than the
// sync's end says, so the addresses are read again after it.
export const scanLagMilliseconds = 1_000
