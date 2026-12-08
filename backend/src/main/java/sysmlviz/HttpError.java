package sysmlviz;

/** An error that maps directly to an HTTP status and a JSON {"error": message} body. */
public final class HttpError extends RuntimeException {
  public final int status;

  public HttpError(int status, String message) {
    super(message);
    this.status = status;
  }
}
