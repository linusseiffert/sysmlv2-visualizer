package sysmlviz;

import java.util.ArrayList;
import java.util.List;

/** JSON data transfer objects (serialized with Gson; field names are the wire format). */
public final class Dto {
  private Dto() {}

  /** Location of an element in a project file. Offsets are UTF-16 character offsets. */
  public static final class Source {
    public String file;
    public int offset, length, line;
  }

  public static final class Diagnostic {
    public String file, severity, message;
    public int line, column, offset, length;
  }

  public static final class TreeNode {
    public String id, name, shortName, keyword, kind;
    public List<String> views = new ArrayList<>();
    public List<TreeNode> children = new ArrayList<>();
    public Source source;
  }

  public static final class ModelInfo {
    public String project;
    public long version;
    public List<String> files;
    public List<TreeNode> tree;
    public List<Diagnostic> diagnostics;
    /** Views defined in the model (view usages). */
    public List<ModelViews.Ref> modelViews;
    public long parseMs, validateMs;
    /** Linked project: files are read in place from this folder (shown with the link root label). */
    public String linkedTo;
    public boolean readOnly;
  }

  /** A diagram as a flat node/edge list; the client filters, lays out and renders it. */
  public static final class Diagram {
    public String view, rootId, title;
    /** Short explanation shown with the diagram (e.g. how a sequence was derived). */
    public String note;
    /** Model-defined view: its viewpoints (stakeholders, concerns) as text. */
    public String viewpoint;
    /** One frame per element below the root (view opened on a package or the whole model). */
    public boolean overview;
    public long version;
    public List<Node> nodes = new ArrayList<>();
    public List<Edge> edges = new ArrayList<>();
  }

  public static final class Node {
    /** Unique id within this diagram (usages appear once per context, so this is a path). */
    public String id;
    /** Id of the model element the node shows (for text sync); several nodes may share it. */
    public String elementId;
    /** Containing node (drawn nested inside it), or null for top level. */
    public String parent;
    /** Node whose collapse hides this node (containment parent or composition owner). */
    public String treeParent;
    /** Hierarchy level used by the depth slider (1 = first level below the diagram root). */
    public int depth;
    /** Swimlane (performing part) of an action in the action flow view. */
    public String lane;
    /** Filter/style category: package, part, port, item, attribute, action, state, ... */
    public String kind;
    public String keyword, name, shortName, type, multiplicity;
    public boolean definition, inherited, conjugated, reference, isAbstract, container;
    /** Port flow direction seen from the owning part: in, out, inout (null if unknown). */
    public String direction;
    public List<Compartment> compartments = new ArrayList<>();
    public String doc;
    public Source source;
  }

  public static final class Compartment {
    public String title;
    /** Lines are long text (e.g. requirement text): wrapped to the box width, a few lines at most. */
    public boolean wrap;
    public List<Line> lines = new ArrayList<>();
  }

  public static final class Line {
    public String text, elementId;
    public boolean inherited;
    public Source source;
  }

  public static final class Edge {
    public String id, kind, source, target, label, elementId;
    public boolean inherited;
    public Source src;
  }
}
