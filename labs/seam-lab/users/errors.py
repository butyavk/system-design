class UsersError(Exception): ...         # business error, e.g. KYC level 0
class UsersUnavailable(Exception): ...   # network: outcome unknown, retry with the same key
