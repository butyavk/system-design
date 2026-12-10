class UsersError(Exception): ...         # business error, e.g. verification level 0
class UsersUnavailable(Exception): ...   # network: outcome unknown, retry with the same key
