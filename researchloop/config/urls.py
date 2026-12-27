from django.urls import path, re_path
from django.contrib.staticfiles.urls import staticfiles_urlpatterns
from django.views.generic import RedirectView
from researchloop.interaction import views
from researchloop.interaction import governance_views

urlpatterns = [path("", views.shell), re_path(r"^api/v1/(?P<path>.*?)/?$", views.api)]
urlpatterns += [
    path("sign-in/", views.shell),
    path("studies/", views.shell),
    path("studies/new/", views.shell),
    path("study-preview/", views.preview_shell),
    re_path(r"^participant/(?P<capability>[^/]+)/review/?$", RedirectView.as_view(url="/participant/%(capability)s/workspace", permanent=False)),
    re_path(r"^(?:study-preview|preview/[^/]+)/review/?$", RedirectView.as_view(url="/study-preview/", permanent=False)),
    re_path(
        r"^studies/(?:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/(?:basics|content|rules|preview|publish|results)/$",
        views.shell,
    ),
    re_path(r"^governance/(?:members|audit|erasure)/$", governance_views.shell),
    re_path(r"^participant/(?P<capability>[^/]+)/(?:introduction|workspace|tasks-complete|receipt)/?$", views.participant_shell),
    re_path(r"^recruit/(?P<capability>[^/]+)/declined/?$", views.participant_shell),
    path("recruit/<str:capability>/versions/<uuid:version_id>", views.participant_shell),
    path("recruit/<str:capability>/versions/<uuid:version_id>/declined", views.participant_shell),
    path("governance/", governance_views.shell),
    path("recruit/<str:capability>", views.participant_shell),
    path("participant/<str:capability>", views.participant_shell),
]
urlpatterns += staticfiles_urlpatterns()
urlpatterns += [
    path("health/live", views.health),
    path("health/ready", views.health, {"readiness": True}),
]
